import WebSocket from 'ws';
import jwt from 'jsonwebtoken';
import { createHmac } from 'node:crypto';

// WS comparison: Layra (@layra/uws state-push) vs NestJS+Fastify+ws
// (@fastify/websocket, raw `ws` protocol — not socket.io, which has
// its own framing/handshake overhead and would answer a different
// question). Two different metrics, deliberately not conflated:
//
//   1. CHURN  — open a fresh connection, subscribe, wait for the
//      ack+snapshot, close. Dominated by TCP handshake + WS upgrade,
//      NOT by per-message dispatch cost — comparable to "how fast can
//      this stack accept brand-new clients," not to HTTP req/s.
//   2. SUSTAINED — open a connection ONCE, then repeatedly send `sub`
//      control frames over that SAME open socket for the run's
//      duration, counting completed round trips. Every repeat re-runs
//      the real guard (fresh HMAC/JWT verify each time — same as a
//      genuine per-message auth check), so this isolates dispatch+auth
//      cost the same way the HTTP benchmark does over its keep-alive
//      connections. This is the fair "is uWS's dispatch actually
//      faster" number.

function mintHarnessToken(tenant, subject) {
  const SECRET = 'benchmark-harness-dev-secret';
  const payloadB64 = Buffer.from(JSON.stringify({ t: tenant, s: subject }), 'utf8').toString('base64url');
  const sig = createHmac('sha256', SECRET).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}
function mintNestToken(tenant, subject) {
  return jwt.sign({ tenant, subject, permissions: ['aggregate.read'] }, 'benchmark-harness-dev-secret', { expiresIn: '1d' });
}

// ── 1. Churn: fresh connection per operation ──────────────────

function subscribeOnce(url, ch, token) {
  return new Promise((resolve) => {
    const headers = token ? { authorization: `Bearer ${token}` } : {};
    const ws = new WebSocket(url, { headers });
    let acked = false;
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { ws.close(); } catch { /* already closed */ }
      resolve(ok);
    };
    const timeout = setTimeout(() => done(false), 5000);
    ws.on('open', () => ws.send(JSON.stringify({ op: 'sub', ch })));
    ws.on('message', (data) => {
      if (!acked) {
        let msg;
        try { msg = JSON.parse(data.toString('utf8')); } catch { return done(false); }
        if (msg.op === 'err') return done(false);
        if (msg.op === 'ack') { acked = true; return; }
        return done(false);
      }
      // Second message = the state snapshot — binary on Layra
      // ([u16 channelId] + payload, not JSON-parseable on its own),
      // plain JSON text on Nest. Either way, its arrival completes
      // the round trip; content isn't inspected.
      done(true);
    });
    ws.on('error', () => done(false));
  });
}

async function benchChurn(name, url, ch, token, { concurrency = 50, durationMs = 10_000 } = {}) {
  console.log(`\n=== ${name} (churn) ===`);
  let completed = 0;
  let failed = 0;
  const start = Date.now();
  const deadline = start + durationMs;

  async function worker() {
    while (Date.now() < deadline) {
      const ok = await subscribeOnce(url, ch, token);
      if (ok) completed++; else failed++;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  const elapsedSec = (Date.now() - start) / 1000;
  const rate = completed / elapsedSec;
  console.log(`completed=${completed} failed=${failed} elapsed=${elapsedSec.toFixed(1)}s rate=${rate.toFixed(0)}/s`);
  return { completed, failed, elapsedSec, rate };
}

// ── 2. Sustained: one connection, many round trips ─────────────

function persistentWorker(url, ch, token, deadline, counter) {
  return new Promise((resolve) => {
    const headers = token ? { authorization: `Bearer ${token}` } : {};
    const ws = new WebSocket(url, { headers });
    let acked = false;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch { /* already closed */ }
      resolve();
    };

    function sendNext() {
      if (Date.now() >= deadline) return finish();
      acked = false;
      ws.send(JSON.stringify({ op: 'sub', ch }));
    }

    ws.on('open', sendNext);
    ws.on('message', (data) => {
      if (!acked) {
        let msg;
        try { msg = JSON.parse(data.toString('utf8')); } catch { return finish(); }
        if (msg.op === 'err') return finish(); // denied — stop this worker
        if (msg.op === 'ack') acked = true;
        return;
      }
      // Second message = snapshot => one full round trip done.
      counter.count++;
      sendNext();
    });
    ws.on('error', finish);
    ws.on('close', finish);
  });
}

async function benchSustained(name, url, ch, token, { concurrency = 50, durationMs = 10_000 } = {}) {
  console.log(`\n=== ${name} (sustained, persistent connections) ===`);
  const counter = { count: 0 };
  const start = Date.now();
  const deadline = start + durationMs;

  await Promise.all(Array.from({ length: concurrency }, () => persistentWorker(url, ch, token, deadline, counter)));

  const elapsedSec = (Date.now() - start) / 1000;
  const rate = counter.count / elapsedSec;
  console.log(`round-trips=${counter.count} elapsed=${elapsedSec.toFixed(1)}s rate=${rate.toFixed(0)}/s`);
  return { count: counter.count, elapsedSec, rate };
}

// ── Run both, both channels, both stacks ────────────────────────

const harnessToken = mintHarnessToken('t1', 'bench-subject');
const nestToken = mintNestToken('t1', 'bench-subject');

const results = { churn: {}, sustained: {} };

results.churn.harnessUnguarded = await benchChurn('Layra — unguarded (agg/public/t1)', 'ws://localhost:4001/stream', 'agg/public/t1', null);
results.churn.harnessGuarded = await benchChurn('Layra — RBAC channel-guarded (agg/private/t1)', 'ws://localhost:4001/stream', 'agg/private/t1', harnessToken);
results.churn.nestUnguarded = await benchChurn('NestJS+Fastify+ws — unguarded (agg/public/t1)', 'ws://localhost:4100/stream', 'agg/public/t1', null);
results.churn.nestGuarded = await benchChurn('NestJS+Fastify+ws — JWT-guarded (agg/private/t1)', 'ws://localhost:4100/stream', 'agg/private/t1', nestToken);

results.sustained.harnessUnguarded = await benchSustained('Layra — unguarded (agg/public/t1)', 'ws://localhost:4001/stream', 'agg/public/t1', null);
results.sustained.harnessGuarded = await benchSustained('Layra — RBAC channel-guarded (agg/private/t1)', 'ws://localhost:4001/stream', 'agg/private/t1', harnessToken);
results.sustained.nestUnguarded = await benchSustained('NestJS+Fastify+ws — unguarded (agg/public/t1)', 'ws://localhost:4100/stream', 'agg/public/t1', null);
results.sustained.nestGuarded = await benchSustained('NestJS+Fastify+ws — JWT-guarded (agg/private/t1)', 'ws://localhost:4100/stream', 'agg/private/t1', nestToken);

console.log('\n\n=== SUMMARY ===');
console.log('-- churn (fresh connection per op) --');
for (const [key, r] of Object.entries(results.churn)) {
  console.log(`${key.padEnd(16)} rate=${r.rate.toFixed(0).padStart(7)}/s  completed=${r.completed} failed=${r.failed}`);
}
console.log('-- sustained (persistent connection, repeated round trips) --');
for (const [key, r] of Object.entries(results.sustained)) {
  console.log(`${key.padEnd(16)} rate=${r.rate.toFixed(0).padStart(7)}/s  round-trips=${r.count}`);
}

console.log(`\nchurn:     harness unguarded / nest unguarded = ${(results.churn.harnessUnguarded.rate / results.churn.nestUnguarded.rate).toFixed(1)}x`);
console.log(`churn:     harness guarded   / nest guarded   = ${(results.churn.harnessGuarded.rate / results.churn.nestGuarded.rate).toFixed(1)}x`);
console.log(`sustained: harness unguarded / nest unguarded = ${(results.sustained.harnessUnguarded.rate / results.sustained.nestUnguarded.rate).toFixed(1)}x`);
console.log(`sustained: harness guarded   / nest guarded   = ${(results.sustained.harnessGuarded.rate / results.sustained.nestGuarded.rate).toFixed(1)}x`);

const fs = await import('node:fs');
fs.writeFileSync(
  new URL(`./results/ws_${new Date().toISOString().replace(/[:.]/g, '-')}.json`, import.meta.url),
  JSON.stringify(results, null, 2),
);
