import { Controller, Post } from '@layra/http';
import type { RequestContext } from '@layra/server';
import {
  EntityLookupRequestSchema, EntityLookupResponseSchema,
  AggregateReadResponseSchema,
  type IEntityLookupRequest, type IEntityLookupResponse, type IAggregateReadResponse,
} from './schemas.js';
import { entityStore, tenantAggregates } from './data.js';
import { identityFromCtx } from './rbac.js';

// @Controller/@Post, not @Feature — @layra/http's HttpTransport only
// implements the route-registration seam (registerRoutes), not the
// RPC-style feature-route seam UwsTransport adds. Same dispatch
// pipeline underneath (server.dispatch: guard → deserialize → handle
// → serialize → reply), just the plain-HTTP-only registration path.
@Controller()
export class BenchController {
  private readonly lookupDto: IEntityLookupResponse = {
    found: 0, updates: 0, firstSeenMs: 0, lastSeenMs: 0,
    metricATotal: 0, metricAAvg: 0, metricAMax: 0, metricACount: 0,
    metricASpread: 0, metricABaseline: 0, metricARate: 0,
  };

  private readonly aggregateDto: IAggregateReadResponse = {
    found: 0, asOfMs: 0, metricATotal: 0, metricACount: 0, metricAAvg: 0,
    metricAMax: 0, metricAEma: 0, metricARate: 0, metricBCount: 0, metricBRate: 0,
    metricCCount: 0, metricCRate: 0, metricDCount: 0, metricDTotal: 0, metricDRate: 0,
  };

  // Unguarded — isolates pure dispatch + protobuf serialization cost
  // against an in-memory Map lookup.
  @Post('/use-case/entity-lookup', {
    requestSchema: EntityLookupRequestSchema,
    responseSchema: EntityLookupResponseSchema,
  })
  entityLookup(ctx: RequestContext): unknown {
    const req = ctx.body as IEntityLookupRequest;
    const r = entityStore.get(req.entityId);
    const d = this.lookupDto;
    if (!r) {
      d.found = 0;
      return d;
    }
    d.found = 1;
    d.updates = r.updates;
    d.firstSeenMs = r.firstSeenMs;
    d.lastSeenMs = r.lastSeenMs;
    d.metricATotal = r.aTotal;
    d.metricAAvg = r.aAvg;
    d.metricAMax = r.aMax;
    d.metricACount = r.aCount;
    d.metricASpread = r.aSpread;
    d.metricABaseline = r.aBaseline;
    d.metricARate = r.aRate;
    return d;
  }

  // RBAC-guarded — real @layra/rbac PermissionEngine.check() behind the
  // static guard, plus an identity re-read for the tenant key.
  @Post('/use-case/aggregate-read', {
    responseSchema: AggregateReadResponseSchema,
    guard: ['aggregate.read'],
  })
  aggregateRead(ctx: RequestContext): unknown {
    const identity = identityFromCtx(ctx);
    const r = tenantAggregates.get(identity?.tenant ?? '');
    const d = this.aggregateDto;
    if (!r) {
      d.found = 0;
      return d;
    }
    d.found = 1;
    d.asOfMs = Date.now();
    d.metricATotal = r.aTotal;
    d.metricACount = r.aCount;
    d.metricAAvg = r.aAvg;
    d.metricAMax = r.aMax;
    d.metricAEma = r.aEma;
    d.metricARate = r.aRate;
    d.metricBCount = r.bCount;
    d.metricBRate = r.bRate;
    d.metricCCount = r.cCount;
    d.metricCRate = r.cRate;
    d.metricDCount = r.dCount;
    d.metricDTotal = r.dTotal;
    d.metricDRate = r.dRate;
    return d;
  }
}
