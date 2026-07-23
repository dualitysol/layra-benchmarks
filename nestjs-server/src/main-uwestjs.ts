// Self-hosted-tier only: NestJS + Fastify (HTTP, unchanged) + uWestJS
// (WS via uWebSockets.js) — the third WS comparison point alongside
// @layra/uws and @fastify/websocket, isolating "does uWS's WS layer
// beat the `ws` library's WS layer" within the same Nest+Fastify app.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { UwsAdapter } from 'uwestjs';
import { AppModuleUwestjs } from './app.module.uwestjs';
import { registerUwestjsStream } from './ws-stream-uwestjs';
import { startPeriodicPerfReport } from './perf-monitor';

const HTTP_PORT = parseInt(process.env.PORT || '4200');
const WS_PORT = parseInt(process.env.UWESTJS_WS_PORT || '8099');

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModuleUwestjs,
    new FastifyAdapter(),
    { logger: false },
  );

  const adapter = new UwsAdapter(app, { port: WS_PORT, path: '/stream' });
  app.useWebSocketAdapter(adapter);
  registerUwestjsStream(adapter);

  await app.listen(HTTP_PORT, '0.0.0.0');
  startPeriodicPerfReport(5000);
  console.log(`NestJS (Fastify + uWestJS) comparison server on :${HTTP_PORT} (HTTP), :${WS_PORT} (/stream WS)`);
}
bootstrap();
