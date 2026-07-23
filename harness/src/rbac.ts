import { PermissionLayout, PermissionEngine, createAccessGuard, createChannelGuard, type AccessGuardFn } from '@layra/rbac';
import { permissions } from './permissions.js';
import { identifyByToken, type Identity } from './identify.js';

export const layout = PermissionLayout.compile(permissions);
export const engine = new PermissionEngine(layout);

// Seed one grant directly (in-memory — no external grant-log store in
// this minimal harness; production wires this through an append-only
// log instead, same PermissionEngine underneath).
engine.onEvent({
  op: 'grant',
  tenant: 't1',
  subject: 'bench-subject',
  target: 'perm:aggregate.read',
  tsMs: Date.now(),
});

function resolveIdentity(get: (name: string) => string | undefined): Identity | null {
  const auth = get('authorization');
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return identifyByToken(auth.slice('Bearer '.length));
}

// Guard→handler identity cache — same technique as the production
// httpGuard: resolve once for the mask check, reuse in the handler
// instead of re-verifying the token a second time.
const identityCache = new WeakMap<object, Identity | null>();

export function identityFromCtx(ctx: unknown): Identity | null {
  const c = ctx as { getHeader?: (name: string) => string | undefined };
  if (identityCache.has(c)) return identityCache.get(c)!;
  if (typeof c.getHeader !== 'function') return null;
  return resolveIdentity((n) => c.getHeader!(n));
}

export function httpGuard(): AccessGuardFn<{ getHeader?: (name: string) => string | undefined }> {
  return createAccessGuard(engine, layout, (ctx) => {
    if (typeof ctx.getHeader !== 'function') return null;
    const identity = resolveIdentity((n) => ctx.getHeader!(n));
    identityCache.set(ctx, identity);
    return identity;
  });
}

// WS subscribe-time guard (@layra/uws onSubscribe seam). Identity comes
// from headers captured at WS upgrade — same Bearer-token scheme as the
// HTTP guard, just resolved once per connection instead of per request.
export interface WsConnInfo {
  headers: Record<string, string>;
}

export function channelGuard() {
  return createChannelGuard(
    engine,
    layout,
    [{ prefix: 'agg/private/', permissions: ['aggregate.read'], tenantSegment: 2 }],
    (conn: WsConnInfo) => {
      const auth = conn.headers['authorization'] ?? '';
      if (!auth.startsWith('Bearer ')) return null;
      return identifyByToken(auth.slice('Bearer '.length));
    },
  );
}
