import WebSocket from 'ws';
import jwt from 'jsonwebtoken';
import { createHmac } from 'node:crypto';

// Self-hosted-tier only: same churn/sustained methodology as bench-ws.mjs,
// extended with a third target — NestJS + Fastify + uWestJS (WS via
// uWebSockets.js, the same native library @layra/uws uses) — isolating
// "does uWS's WS layer beat the `ws` library's WS layer" within the same
// Nest+Fastify app, as opposed to bench-ws.mjs's Layra-vs-NestJS+ws
// framework-level comparison.
//
// Auth transport differs for the uWestJS target: it has no upgrade-time
// header/query capture (checked directly against uwestjs 1.0.1's
// source — no getUrl/getQuery handling in its adapter at all), so the
// token travels in the message body instead of a Bearer header. Same
// verify cost, different wire placement — see ws-stream-uwestjs.ts.

function mintHarnessToken(tenant, subject) {
  const SECRET = 'benchmark-harness-dev-secret';
  const payloadB64 = Buffer.from(JSON.stringify({ t: tenant, s: subject }), 'utf8').toString('base64url');
  const sig = createHmac('sha256', SECRET).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}
function mintNestToken(tenant, subject) {
  return jwt.sign({ tenant, subject, permissions: ['aggregate.read'] }, 'benchmark-harness-dev-secret', { expiresIn: '1d' });
}

function subscribeOnce(url, ch, token, tokenInBody) {
  return new Promise((resolve) => {
    const headers = token && !tokenInBody ? { authorization: `Bearer ${token}` } : {};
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
    ws.on('open', () => {
      const msg = { op: 'sub', ch };
      if (tokenInBody && token) msg.token = token;
      ws.send(JSON.stringify(msg));
    });
    ws.on('message', (data) => {
      if (!acked) {
        let msg;
        try { msg = JSON.parse(data.toString('utf8')); } catch { return done(false); }
        if (msg.op === 'err') return done(false);
        if (msg.op === 'ack') { acked = true; return; }
        return done(false);
      }
      done(true);
    });
    ws.on('error', () => done(false));
  });
}

async function benchChurn(name, url, ch, token, { concurrency = 50, durationMs = 10_000, tokenInBody = false } = {}) {
  console.log(`\n=== ${name} (churn) ===`);
  let completed = 0;
  let failed = 0;
  const start = Date.now();
  const deadline = start + durationMs;

  async function worker() {
    while (Date.now() < deadline) {
      const ok = await subscribeOnce(url, ch, token, tokenInBody);
      if (ok) completed++; else failed++;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  const elapsedSec = (Date.now() - start) / 1000;
  const rate = completed / elapsedSec;
  console.log(`completed=${completed} failed=${failed} elapsed=${elapsedSec.toFixed(1)}s rate=${rate.toFixed(0)}/s`);
  return { completed, failed, elapsedSec, rate };
}

function persistentWorker(url, ch, token, deadline, counter, tokenInBody) {
  return new Promise((resolve) => {
    const headers = token && !tokenInBody ? { authorization: `Bearer ${token}` } : {};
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
      const msg = { op: 'sub', ch };
      if (tokenInBody && token) msg.token = token;
      ws.send(JSON.stringify(msg));
    }

    ws.on('open', sendNext);
    ws.on('message', (data) => {
      if (!acked) {
        let msg;
        try { msg = JSON.parse(data.toString('utf8')); } catch { return finish(); }
        if (msg.op === 'err') return finish();
        if (msg.op === 'ack') acked = true;
        return;
      }
      counter.count++;
      sendNext();
    });
    ws.on('error', finish);
    ws.on('close', finish);
  });
}

async function benchSustained(name, url, ch, token, { concurrency = 50, durationMs = 10_000, tokenInBody = false } = {}) {
  console.log(`\n=== ${name} (sustained, persistent connections) ===`);
  const counter = { count: 0 };
  const start = Date.now();
  const deadline = start + durationMs;

  await Promise.all(Array.from({ length: concurrency }, () => persistentWorker(url, ch, token, deadline, counter, tokenInBody)));

  const elapsedSec = (Date.now() - start) / 1000;
  const rate = counter.count / elapsedSec;
  console.log(`round-trips=${counter.count} elapsed=${elapsedSec.toFixed(1)}s rate=${rate.toFixed(0)}/s`);
  return { count: counter.count, elapsedSec, rate };
}

const harnessToken = mintHarnessToken('t1', 'bench-subject');
const nestToken = mintNestToken('t1', 'bench-subject');

const targets = [
  { key: 'layraUws', label: 'Layra (@layra/uws)', url: 'ws://localhost:4001/stream', token: harnessToken, tokenInBody: false },
  { key: 'nestFastifyWs', label: 'NestJS+Fastify+ws (@fastify/websocket)', url: 'ws://localhost:4100/stream', token: nestToken, tokenInBody: false },
  { key: 'nestUwestjs', label: 'NestJS+Fastify+uWestJS (uWebSockets.js)', url: 'ws://localhost:8099/stream', token: nestToken, tokenInBody: true },
];

const results = { churn: {}, sustained: {} };

for (const t of targets) {
  results.churn[`${t.key}Unguarded`] = await benchChurn(`${t.label} — unguarded`, t.url, 'agg/public/t1', null, { tokenInBody: t.tokenInBody });
  results.churn[`${t.key}Guarded`] = await benchChurn(`${t.label} — guarded`, t.url, 'agg/private/t1', t.token, { tokenInBody: t.tokenInBody });
}
for (const t of targets) {
  results.sustained[`${t.key}Unguarded`] = await benchSustained(`${t.label} — unguarded`, t.url, 'agg/public/t1', null, { tokenInBody: t.tokenInBody });
  results.sustained[`${t.key}Guarded`] = await benchSustained(`${t.label} — guarded`, t.url, 'agg/private/t1', t.token, { tokenInBody: t.tokenInBody });
}

console.log('\n\n=== SUMMARY (3-way, self-hosted tier) ===');
console.log('-- churn --');
for (const [key, r] of Object.entries(results.churn)) {
  console.log(`${key.padEnd(20)} rate=${r.rate.toFixed(0).padStart(7)}/s  completed=${r.completed} failed=${r.failed}`);
}
console.log('-- sustained --');
for (const [key, r] of Object.entries(results.sustained)) {
  console.log(`${key.padEnd(20)} rate=${r.rate.toFixed(0).padStart(7)}/s  round-trips=${r.count}`);
}

const fs = await import('node:fs');
fs.writeFileSync(
  new URL(`./results/ws-selfhosted_${new Date().toISOString().replace(/[:.]/g, '-')}.json`, import.meta.url),
  JSON.stringify(results, null, 2),
);
