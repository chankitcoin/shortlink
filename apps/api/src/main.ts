import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { loadConfig } from './config/app-config';
import { initErrorReporting } from './observability/error-reporting';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  await initErrorReporting();
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    bodyParser: false,
  });
  configureApp(app, config);
  if (config.host) await app.listen(config.port, config.host);
  else await app.listen(config.port);
  new Logger('Bootstrap').log(
    `API listening on ${config.host ?? ''}:${config.port} (${config.nodeEnv})`,
  );
}

void bootstrap();
