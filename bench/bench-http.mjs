import autocannon from 'autocannon';
import jwt from 'jsonwebtoken';
import { createHmac } from 'node:crypto';

// Layra side (:4000) is @layra/http — node:http under the hood, the
// same plain-HTTP layer NestJS+Fastify ultimately sits on. @layra/uws
// is deliberately NOT used for this comparison: it's a specialized
// socket layer, and pitting it against NestJS+Fastify here would
// measure "custom C++ socket core vs Node's http module" rather than
// "framework dispatch overhead" — a separate question, answered by
// bench-ws.mjs instead.

function mintHarnessToken(tenant, subject) {
  const SECRET = 'benchmark-harness-dev-secret';
  const payloadB64 = Buffer.from(JSON.stringify({ t: tenant, s: subject }), 'utf8').toString('base64url');
  const sig = createHmac('sha256', SECRET).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}
function mintNestToken(tenant, subject) {
  return jwt.sign({ tenant, subject, permissions: ['aggregate.read'] }, 'benchmark-harness-dev-secret', { expiresIn: '1d' });
}

function entityLookupBody() {
  const b = Buffer.alloc(65);
  const name = 'entity-000000';
  b[0] = name.length;
  b.write(name, 1, 'ascii');
  return b;
}

async function bench(name, opts) {
  console.log(`\n=== ${name} ===`);
  const result = await autocannon({ connections: 100, duration: 15, ...opts });
  console.log(autocannon.printResult(result, { renderResultsTable: false }));
  return result;
}

const harnessToken = mintHarnessToken('t1', 'bench-subject');
const nestToken = mintNestToken('t1', 'bench-subject');

const results = {};

results.harnessUnguarded = await bench('Layra (@layra/http) — unguarded entity-lookup', {
  url: 'http://localhost:4000/use-case/entity-lookup',
  method: 'POST',
  body: entityLookupBody(),
});

results.harnessGuarded = await bench('Layra (@layra/http) — RBAC-guarded aggregate-read', {
  url: 'http://localhost:4000/use-case/aggregate-read',
  method: 'POST',
  headers: { authorization: `Bearer ${harnessToken}` },
});

results.nestUnguarded = await bench('NestJS + Fastify — unguarded entity-lookup', {
  url: 'http://localhost:4100/use-case/entity-lookup',
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ entityId: 'entity-000000' }),
});

results.nestGuarded = await bench('NestJS + Fastify — JWT-guarded aggregate-read', {
  url: 'http://localhost:4100/use-case/aggregate-read',
  method: 'POST',
  headers: { authorization: `Bearer ${nestToken}` },
});

console.log('\n\n=== SUMMARY (HTTP) ===');
for (const [key, r] of Object.entries(results)) {
  console.log(`${key.padEnd(16)} req/s avg=${r.requests.average.toFixed(0).padStart(7)}  p50=${r.latency.p50}ms p99=${r.latency.p99}ms`);
}

console.log(`\nharness unguarded / nest unguarded = ${(results.harnessUnguarded.requests.average / results.nestUnguarded.requests.average).toFixed(1)}x`);
console.log(`harness guarded   / nest guarded   = ${(results.harnessGuarded.requests.average / results.nestGuarded.requests.average).toFixed(1)}x`);

const fs = await import('node:fs');
fs.writeFileSync(
  new URL(`./results/http_${new Date().toISOString().replace(/[:.]/g, '-')}.json`, import.meta.url),
  JSON.stringify(results, null, 2),
);
