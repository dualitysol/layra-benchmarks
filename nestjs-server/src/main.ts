import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyWebsocket from '@fastify/websocket';
import { AppModule } from './app.module';
import { registerWsStream } from './ws-stream';
import { startPeriodicPerfReport } from './perf-monitor';

async function bootstrap() {
  // Fastify adapter — NestJS's fastest first-party HTTP adapter, and
  // the pairing this comparison targets (Express is dropped: it's not
  // the interesting comparison point here).
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter(),
    { logger: false },
  );

  // Raw @fastify/websocket route registered directly on the underlying
  // Fastify instance — NestJS's own @WebSocketGateway() abstraction
  // targets socket.io (or drops Fastify entirely for a bare `ws`
  // adapter), so this is the idiomatic way to get real WebSocket
  // support on a NestJS+Fastify app without changing protocol.
  const fastify = app.getHttpAdapter().getInstance();
  await fastify.register(fastifyWebsocket);
  registerWsStream(fastify);

  await app.listen(4100, '0.0.0.0');
  startPeriodicPerfReport(5000);
  console.log('NestJS (Fastify adapter) comparison server on :4100 (HTTP + /stream WS)');
}
bootstrap();
