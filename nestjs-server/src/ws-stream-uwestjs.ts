import type { UwsAdapter } from 'uwestjs';
import * as jwt from 'jsonwebtoken';
import { tenantAggregates } from './data';

const SECRET = 'benchmark-harness-dev-secret';

// Same {op:'sub', ch} protocol as ws-stream.ts (@fastify/websocket), just
// wired through uWestJS's raw setWebSocketHandler() API instead of the
// @SubscribeMessage() decorator layer. Decorator-based routing in uWestJS
// 1.0.1 has a confirmed parameter-binding bug — @MessageBody() and
// @ConnectedSocket() resolve swapped, so @MessageBody() actually receives
// the socket wrapper, not the sent payload (reproduced directly: sending
// {ch: 'x'} arrives as the UwsSocketImpl instance instead). The raw
// handler API doesn't go through that code path, avoiding the bug, and
// keeps the same on-the-wire {op, ch} shape so the bench client needs no
// per-target protocol branching.
//
// uWestJS auth model differs from the other two servers: this adapter's
// upgrade handling isn't customizable (checked: uws.adapter.js does no
// getUrl/getQuery capture at all), so there's no upgrade-time header or
// query string available to read a bearer token from the way @layra/uws
// and @fastify/websocket do. The token travels in the message body
// instead — {op:'sub', ch, token} — which is also the pattern uWestJS's
// own README uses for its WsAuthGuard example (reads the token from
// the message data, not a header). Same one-verify-per-message-that-
// needs-it cost, different transport for the credential; disclosed here
// rather than glossed over.
export function registerUwestjsStream(adapter: UwsAdapter): void {
  adapter.setWebSocketHandler({
    handleConnection: () => {},
    handleMessage: (ws: any, raw: string) => {
      let msg: { op?: string; ch?: string; token?: string };
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (msg.op !== 'sub' || typeof msg.ch !== 'string') return;
      const ch = msg.ch;

      if (ch.startsWith('agg/private/')) {
        const token = msg.token;
        if (!token) {
          adapter.sendToClient(ws.id, { op: 'err', ch, error: 'denied' });
          return;
        }
        let payload: any;
        try {
          payload = jwt.verify(token, SECRET);
        } catch {
          adapter.sendToClient(ws.id, { op: 'err', ch, error: 'denied' });
          return;
        }
        if (!payload.permissions?.includes('aggregate.read')) {
          adapter.sendToClient(ws.id, { op: 'err', ch, error: 'denied' });
          return;
        }
      }

      adapter.sendToClient(ws.id, { op: 'ack', ch });
      const agg = tenantAggregates.get('t1')!;
      adapter.sendToClient(ws.id, {
        asOfMs: Date.now(), metricATotal: agg.aTotal, metricACount: agg.aCount,
        metricAAvg: agg.aAvg, metricAMax: agg.aMax, metricAEma: agg.aEma, metricARate: agg.aRate,
        metricBCount: agg.bCount, metricBRate: agg.bRate,
        metricCCount: agg.cCount, metricCRate: agg.cRate,
        metricDCount: agg.dCount, metricDTotal: agg.dTotal, metricDRate: agg.dRate,
      });
    },
    handleDisconnect: () => {},
  });
}
