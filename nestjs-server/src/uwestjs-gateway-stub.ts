import { WebSocketGateway } from '@nestjs/websockets';

// Empty gateway — NestJS only initializes/binds a WS adapter's create()
// (and thus its listen socket) when it detects at least one
// @WebSocketGateway()-decorated provider in the module. We route all
// actual messages through UwsAdapter.setWebSocketHandler() (the raw API,
// see ws-stream-uwestjs.ts) to avoid a confirmed @MessageBody()/
// @ConnectedSocket() parameter-swap bug in the decorator-based routing
// path — but the module still needs this stub present so Nest triggers
// adapter initialization at all.
@WebSocketGateway()
export class UwestjsGatewayStub {}
