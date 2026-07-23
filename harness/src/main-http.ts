// HTTP-only entrypoint — @layra/http (node:http under the hood), the
// fair baseline for a plain-HTTP comparison against NestJS+Fastify.
// @layra/uws is deliberately NOT used here: it's a specialized socket
// layer, not a plain HTTP stack, so pitting it against NestJS+Fastify
// would measure "custom C++ socket core vs Node's http module" rather
// than "framework dispatch overhead" — a different, separate question
// answered by the WS comparison (main-ws.ts) instead.
import { Bootstrap } from '@layra/server';
import { HttpTransport } from '@layra/http';
import { ProtobufSerializer } from '@layra/proto';
import { httpGuard } from './rbac.js';
import { BenchController } from './http.controller.js';
import { startPeriodicPerfReport } from './perf-monitor.js';

const PORT = parseInt(process.env.PORT || '4000');

async function main() {
  const transport = new HttpTransport({
    port: PORT,
    host: '0.0.0.0',
    poolSize: 50_000,
  });
  const serializer = new ProtobufSerializer();
  const app = new Bootstrap(transport, serializer);

  app.register(BenchController);

  const guard = httpGuard();
  for (const [, entry] of app.server.handlerRegistry.entries()) {
    if (entry.guard) guard.precompile(entry.guard);
  }
  app.server.setAccessGuard((g, ctx: any) => guard(g, ctx));

  await app.start();
  startPeriodicPerfReport(5000);
  console.log(`benchmark harness (HTTP transport) listening on :${PORT}`);
}

main();
