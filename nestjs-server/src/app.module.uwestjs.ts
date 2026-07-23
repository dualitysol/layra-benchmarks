import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { UwestjsGatewayStub } from './uwestjs-gateway-stub';

@Module({
  controllers: [AppController],
  providers: [UwestjsGatewayStub],
})
export class AppModuleUwestjs {}
