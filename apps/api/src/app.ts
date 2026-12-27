import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { IoAdapter } from '@nestjs/platform-socket.io';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { config } from './config.js';

export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // Webhook signatures cover the exact bytes that were sent.
    rawBody: true,
    logger: config.NODE_ENV === 'test' ? ['error'] : ['error', 'warn', 'log'],
  });
  app.setGlobalPrefix('v1');
  app.set('trust proxy', config.TRUST_PROXY);
  // Upgrading to https would break the test checkout page on a phone that opens it over the local network.
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }));
  app.enableCors({ origin: config.CORS_ORIGINS.split(',') });
  app.useWebSocketAdapter(new IoAdapter(app));
  app.enableShutdownHooks();
  return app;
}
