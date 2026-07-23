import type { FastifyInstance } from 'fastify';
import * as jwt from 'jsonwebtoken';
import { tenantAggregates } from './data';

const SECRET = 'benchmark-harness-dev-secret';

// Mirrors the private harness's @layra/uws state-push protocol so the
// two sides answer the same subscribe/ack/guard round trip: client
// sends {op:'sub', ch}, server replies {op:'ack', ch} then the current
// state snapshot — or {op:'err', ch, error} if ch is gated and the
// Bearer token (read from the WS upgrade request, same as the HTTP
// guard) doesn't carry the `aggregate.read` permission.
export function registerWsStream(fastify: FastifyInstance): void {
  fastify.get('/stream', { websocket: true }, (socket, req) => {
    socket.on('message', (raw: Buffer) => {
      let msg: { op?: string; ch?: string };
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }
      if (msg.op !== 'sub' || typeof msg.ch !== 'string') return;
      const ch = msg.ch;

      if (ch.startsWith('agg/private/')) {
        const authHeader = (req.headers['authorization'] as string) || '';
        if (!authHeader.startsWith('Bearer ')) {
          socket.send(JSON.stringify({ op: 'err', ch, error: 'denied' }));
          return;
        }
        let payload: any;
        try {
          payload = jwt.verify(authHeader.slice('Bearer '.length), SECRET);
        } catch {
          socket.send(JSON.stringify({ op: 'err', ch, error: 'denied' }));
          return;
        }
        if (!payload.permissions?.includes('aggregate.read')) {
          socket.send(JSON.stringify({ op: 'err', ch, error: 'denied' }));
          return;
        }
      }

      socket.send(JSON.stringify({ op: 'ack', ch }));
      const agg = tenantAggregates.get('t1')!;
      socket.send(JSON.stringify({
        asOfMs: Date.now(), metricATotal: agg.aTotal, metricACount: agg.aCount,
        metricAAvg: agg.aAvg, metricAMax: agg.aMax, metricAEma: agg.aEma, metricARate: agg.aRate,
        metricBCount: agg.bCount, metricBRate: agg.bRate,
        metricCCount: agg.cCount, metricCRate: agg.cRate,
        metricDCount: agg.dCount, metricDTotal: agg.dTotal, metricDRate: agg.dRate,
      }));
    });
  });
}
