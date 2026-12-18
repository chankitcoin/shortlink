import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppConfig } from './config/app-config';
import { AllExceptionsFilter } from './common/http-exception.filter';
import { refusePublicRequests } from './common/local-only';
import { createValidationPipe } from './common/validation';

export const API_PREFIX = 'api/v1';

const PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * JSON.parse reviver: a body with a `__proto__`/`constructor`/`prototype` key at any depth is a
 * prototype-pollution attempt (no DTO uses these names). Throwing here makes body-parser answer
 * 400 VALIDATION_ERROR before any code sees the object.
 */
export function refusePrototypeKeys(key: string, value: unknown): unknown {
  if (PROTOTYPE_KEYS.has(key)) throw new SyntaxError('Forbidden key in JSON body');
  return value;
}

/** Listens on `config.host`, or on every interface when it is not set (dev, CI). */
export async function listen(app: INestApplication, config: AppConfig): Promise<void> {
  if (config.host) await app.listen(config.port, config.host);
  else await app.listen(config.port);
}

/** Everything main.ts and the integration tests share, so tests run the real HTTP stack. */
export function configureApp(app: INestApplication, config: AppConfig): void {
  const express = app as NestExpressApplication;
  express.set('trust proxy', config.trustProxy);
  express.disable('x-powered-by');

  app.setGlobalPrefix(API_PREFIX);
  app.use(
    helmet({
      // JSON API: nothing may load or frame it. Pages (warning page) set their own CSP.
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      crossOriginResourcePolicy: { policy: 'same-site' },
      referrerPolicy: { policy: 'no-referrer' },
      xFrameOptions: { action: 'deny' },
      strictTransportSecurity: config.isProduction
        ? { maxAge: 15552000, includeSubDomains: true }
        : false,
    }),
  );
  app.enableCors({
    origin: [config.appUrl],
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    exposedHeaders: ['Retry-After'],
    maxAge: 600,
  });
  // API answers carry tokens and user data: no browser or proxy cache unless a route says so
  // (QR, health and redirect set their own Cache-Control after this).
  app.use((_req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  if (config.localOnly) app.use(refusePublicRequests);
  // After helmet/CORS/no-store, so 400/413 parser errors carry the same headers.
  express.useBodyParser('json', { limit: '16kb', reviver: refusePrototypeKeys });
  app.use(cookieParser());
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();
}
