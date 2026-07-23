// WS-only entrypoint — @layra/uws's native state-push layer (binary
// frames over uWebSockets.js). This is the fair comparison point for
// NestJS+Fastify+ws: both sides are doing real-time channel push over
// a raw WebSocket, not a plain HTTP request/response.
//
// Two channels, mirroring the HTTP unguarded/guarded pair:
//   agg/public/t1   — no rule matches → open, no auth
//   agg/private/t1  — gated by createChannelGuard (Bearer token +
//                      `aggregate.read` permission, tenant-scoped)
import { Bootstrap } from '@layra/server';
import { UwsTransport } from '@layra/uws';
import { ProtobufSerializer } from '@layra/proto';
import { channelGuard } from './rbac.js';
import { tenantAggregates } from './data.js';
import { startPeriodicPerfReport } from './perf-monitor.js';

const PORT = parseInt(process.env.WS_PORT || '4001');

async function main() {
  const transport = new UwsTransport({
    port: PORT,
    host: '0.0.0.0',
    poolSize: 1_000,
    ws: {
      path: '/stream',
      onSubscribe: channelGuard(),
    },
  });
  const serializer = new ProtobufSerializer();
  const app = new Bootstrap(transport, serializer);

  await app.start();

  // Seed a retained snapshot on both channels so a subscriber gets
  // current state immediately after the ack (same semantics the HTTP
  // aggregate-read use-case reads from — just pushed, not pulled).
  const agg = tenantAggregates.get('t1')!;
  const payload = Buffer.from(JSON.stringify({
    asOfMs: Date.now(), metricATotal: agg.aTotal, metricACount: agg.aCount,
    metricAAvg: agg.aAvg, metricAMax: agg.aMax, metricAEma: agg.aEma, metricARate: agg.aRate,
    metricBCount: agg.bCount, metricBRate: agg.bRate,
    metricCCount: agg.cCount, metricCRate: agg.cRate,
    metricDCount: agg.dCount, metricDTotal: agg.dTotal, metricDRate: agg.dRate,
  }), 'utf8');
  transport.publishState('agg/public/t1', payload);
  transport.publishState('agg/private/t1', payload);

  startPeriodicPerfReport(5000);
  console.log(`benchmark harness (uWS state-push) listening on :${PORT}`);
}

main();
