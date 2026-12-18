import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp, listen } from './app.setup';
import { loadConfig } from './config/app-config';
import { initErrorReporting } from './observability/error-reporting';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  await initErrorReporting();
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    bodyParser: false,
  });
  configureApp(app, config);
  await listen(app, config);
  if (config.localOnly) {
    new Logger('LocalOnly').warn(
      'LOCAL_ONLY_MODE is on: CAPTCHA and Safe Browsing are OFF. Do NOT open this site to the public. ' +
        'Requests through a public address are refused.',
    );
  }
  if (config.publicWithoutKeys) {
    new Logger('Public').warn(
      'PUBLIC_WITHOUT_KEYS is on: the site is open WITHOUT CAPTCHA and Safe Browsing. ' +
        'Bots can sign up and dangerous destinations are not detected.',
    );
  }
  new Logger('Bootstrap').log(
    `API listening on ${config.host ?? '*'}:${config.port} (${config.nodeEnv})`,
  );
}

void bootstrap();
