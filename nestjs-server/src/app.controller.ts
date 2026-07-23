import { Controller, Post, Body, UseGuards, Req } from '@nestjs/common';
import { AggregateReadGuard } from './auth.guard';
import { entityStore, tenantAggregates } from './data';

@Controller()
export class AppController {
  // Unguarded — parallels the private harness's entity-lookup (no
  // guard, one Map lookup, 11-field JSON response).
  @Post('use-case/entity-lookup')
  entityLookup(@Body() body: { entityId: string }) {
    const r = entityStore.get(body.entityId);
    if (!r) {
      return {
        found: 0, updates: 0, firstSeenMs: 0, lastSeenMs: 0, metricATotal: 0,
        metricAAvg: 0, metricAMax: 0, metricACount: 0, metricASpread: 0,
        metricABaseline: 0, metricARate: 0,
      };
    }
    return {
      found: 1, updates: r.updates, firstSeenMs: r.firstSeenMs, lastSeenMs: r.lastSeenMs,
      metricATotal: r.aTotal, metricAAvg: r.aAvg, metricAMax: r.aMax, metricACount: r.aCount,
      metricASpread: r.aSpread, metricABaseline: r.aBaseline, metricARate: r.aRate,
    };
  }

  // Guarded — parallels the private harness's aggregate-read (JWT auth
  // guard + permission check, 4-metric-group, 15-field JSON response).
  @Post('use-case/aggregate-read')
  @UseGuards(AggregateReadGuard)
  aggregateRead(@Req() req: any) {
    const tenant = req.identity?.tenant ?? '';
    const r = tenantAggregates.get(tenant);
    if (!r) {
      return {
        found: 0, asOfMs: 0, metricATotal: 0, metricACount: 0, metricAAvg: 0, metricAMax: 0,
        metricAEma: 0, metricARate: 0, metricBCount: 0, metricBRate: 0, metricCCount: 0,
        metricCRate: 0, metricDCount: 0, metricDTotal: 0, metricDRate: 0,
      };
    }
    return {
      found: 1, asOfMs: Date.now(),
      metricATotal: r.aTotal, metricACount: r.aCount, metricAAvg: r.aAvg, metricAMax: r.aMax,
      metricAEma: r.aEma, metricARate: r.aRate,
      metricBCount: r.bCount, metricBRate: r.bRate,
      metricCCount: r.cCount, metricCRate: r.cRate,
      metricDCount: r.dCount, metricDTotal: r.dTotal, metricDRate: r.dRate,
    };
  }
}
