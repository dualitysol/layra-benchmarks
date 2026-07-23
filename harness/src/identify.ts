// Minimal HMAC-SHA256 bearer token identity — same technique as the
// production auth layer this harness benchmarks (verify-only cost,
// synchronous, no external I/O). Not a security module; a load-test
// fixture that pays the same crypto cost per request.

import { createHmac, timingSafeEqual } from 'node:crypto';

const SECRET = 'benchmark-harness-dev-secret';

export interface Identity {
  tenant: string;
  subject: string;
}

function sign(payloadB64: string): string {
  return createHmac('sha256', SECRET).update(payloadB64).digest('base64url');
}

export function mintToken(tenant: string, subject: string): string {
  const payloadB64 = Buffer.from(JSON.stringify({ t: tenant, s: subject }), 'utf8').toString('base64url');
  return `${payloadB64}.${sign(payloadB64)}`;
}

export function identifyByToken(token: string): Identity | null {
  const dot = token.indexOf('.');
  if (dot < 0) return null;
  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);

  let actual: Buffer;
  try {
    actual = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  const expected = Buffer.from(sign(payloadB64), 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

  try {
    const wire = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (typeof wire.t !== 'string' || typeof wire.s !== 'string') return null;
    return { tenant: wire.t, subject: wire.s };
  } catch {
    return null;
  }
}
