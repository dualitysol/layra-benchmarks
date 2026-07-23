import WebSocket from 'ws';
import { createHmac } from 'node:crypto';

// Self-hosted-tier only: how many concurrent authenticated WS connections
// can Layra (@layra/uws) hold open, on one core, without failures.
//
// Ephemeral-port ceiling: one client process, one destination port, shares
// one pool of ~28k source ports on this machine's kernel (32768-60999).
// That's a CLIENT-side artifact, not a server-side limit — the server can
// accept from many different real clients without this ceiling at all.
// The honest way to validate past ~25-28k from a single test machine is
// to shard the CLIENT across multiple SERVER ports (each destination port
// gets its own independent ephemeral-port pool), started as separate
// worker processes. Default target here is 200k across 8 ports (25k each);
// pass TARGET=500000 and PORTS=16 (or more) to push further, provided the
// machine has the RAM for it (~2KB/connection server-side, confirmed
// empirically in earlier runs).

import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TARGET = parseInt(process.env.TARGET || '200000', 10);
const NUM_PORTS = parseInt(process.env.PORTS || '8', 10);
const BASE_PORT = parseInt(process.env.BASE_PORT || '4001', 10);
const STEP = parseInt(process.env.STEP || '25000', 10);
const PER_PORT_TARGET = Math.ceil(TARGET / NUM_PORTS);

function mintHarnessToken(tenant, subject) {
  const SECRET = 'benchmark-harness-dev-secret';
  const payloadB64 = Buffer.from(JSON.stringify({ t: tenant, s: subject }), 'utf8').toString('base64url');
  const sig = createHmac('sha256', SECRET).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

// ── Worker mode: holds connections open against ONE port ────────

if (process.env.WORKER_PORT) {
  const port = parseInt(process.env.WORKER_PORT, 10);
  const target = parseInt(process.env.WORKER_TARGET, 10);
  const token = process.env.WORKER_TOKEN;
  const held = [];
  let failures = 0;
  let pending = 0;

  function openOne() {
    pending++;
    const ws = new WebSocket(`ws://localhost:${port}/stream`, { headers: { authorization: `Bearer ${token}` } });
    ws.on('open', () => {
      pending--;
      ws.send(JSON.stringify({ op: 'sub', ch: 'agg/private/t1' }));
      held.push(ws);
    });
    ws.on('error', () => { pending--; failures++; });
  }

  // Only launches enough new connections to bring (held + in-flight) up to
  // n — without tracking in-flight separately, the async gap between
  // "launch" and "held.length increments" causes overshoot under load
  // (each stalled 50ms tick would otherwise re-launch a full new batch).
  async function growTo(n) {
    while (held.length + pending < n) {
      const batch = Math.min(500, n - held.length - pending);
      for (let i = 0; i < batch; i++) openOne();
      await new Promise((r) => setTimeout(r, 50));
    }
    while (pending > 0) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  (async () => {
    for (let n = STEP; n <= target; n += STEP) {
      await growTo(Math.min(n, target));
      process.send({ port, held: held.length, failures });
    }
    await growTo(target);
    process.send({ port, held: held.length, failures, done: true });
  })();

  process.on('message', (m) => {
    if (m === 'close-all') {
      for (const ws of held) { try { ws.close(); } catch { /* ignore */ } }
      process.send({ port, closed: true });
    }
  });
  process.on('disconnect', () => process.exit(0));
} else {
  // ── Coordinator mode ──────────────────────────────────────────
  runCoordinator();
}

async function runCoordinator() {
  console.log(`=== WS connection-scale test: target=${TARGET} across ${NUM_PORTS} ports (${PER_PORT_TARGET}/port) ===`);
  const token = mintHarnessToken('t1', 'bench-subject');
  const self = fileURLToPath(import.meta.url);

  const workers = [];
  for (let i = 0; i < NUM_PORTS; i++) {
    const port = BASE_PORT + i;
    const child = fork(self, [], {
      env: { ...process.env, WORKER_PORT: String(port), WORKER_TARGET: String(PER_PORT_TARGET), WORKER_TOKEN: token },
    });
    workers.push({ port, child, held: 0, failures: 0, done: false });
  }

  await new Promise((resolve) => {
    let doneCount = 0;
    for (const w of workers) {
      w.child.on('message', (m) => {
        if (m.closed) return; // close-all ack — no held/failures fields
        w.held = m.held;
        w.failures = m.failures;
        if (m.done) {
          w.done = true;
          doneCount++;
          if (doneCount === workers.length) resolve();
        }
        const total = workers.reduce((s, x) => s + x.held, 0);
        const totalFail = workers.reduce((s, x) => s + x.failures, 0);
        console.log(`[progress] total held=${total} failures=${totalFail} (port ${w.port}: ${w.held})`);
      });
    }
  });

  const finalTotal = workers.reduce((s, w) => s + w.held, 0);
  const finalFailures = workers.reduce((s, w) => s + w.failures, 0);
  console.log(`\n=== RESULT: ${finalTotal}/${TARGET} held, ${finalFailures} failures ===`);

  const mem = process.memoryUsage();
  console.log(`coordinator memory: rss=${(mem.rss / 1048576).toFixed(1)}MB`);

  for (const w of workers) w.child.send('close-all');
  await new Promise((r) => setTimeout(r, 2000));
  for (const w of workers) w.child.disconnect();

  const fs = await import('node:fs');
  fs.writeFileSync(
    new URL(`./results/ws-scale_${new Date().toISOString().replace(/[:.]/g, '-')}.json`, import.meta.url),
    JSON.stringify({ target: TARGET, held: finalTotal, failures: finalFailures, ports: NUM_PORTS }, null, 2),
  );
}
