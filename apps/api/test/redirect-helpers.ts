import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { RedisMemoryServer } from 'redis-memory-server';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { testConfig } from './app-helpers';

/**
 * Throwaway redis-server from redis-memory-server. REDIS_URL from the environment is ignored,
 * so tests can never touch the OpenBot system Redis (ARCHITECTURE §9.9).
 */
export async function startTestRedis() {
  const server = new RedisMemoryServer({ instance: { ip: '127.0.0.1' } });
  await server.start();
  const host = await server.getIp();
  const port = await server.getPort();
  if (!['127.0.0.1', 'localhost'].includes(host) || port === 6379) {
    await server.stop();
    throw new Error(`Refusing to run tests against ${host}:${port}; expected a private redis`);
  }
  return { url: `redis://${host}:${port}`, stop: () => server.stop() };
}

export const TEST_IP_SECRET = 'test-ip-hash-secret-0123456789abcdef';

/**
 * Boots the real app (AppModule + configureApp, so helmet/prefix/trust proxy are as in prod)
 * on the given servers. Clients pick their IP with X-Forwarded-For (trust proxy = loopback).
 */
export async function bootRedirectApp(
  env: { mongoUri: string; redisUrl: string } & Record<string, string>,
  overrides: Array<[token: unknown, value: unknown]> = [],
): Promise<INestApplication> {
  const { mongoUri, redisUrl, ...extra } = env;
  const vars: Record<string, string> = {
    MONGODB_URI: mongoUri,
    REDIS_URL: redisUrl,
    CLICK_FLUSH_MS: '30',
    REDIRECT_RATE_LIMIT: '300',
    ...extra,
  };
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    process.env[k] = v;
  }
  try {
    const config = testConfig({ trustProxy: 'loopback', ipHashSecret: TEST_IP_SECRET });
    const builder = Test.createTestingModule({ imports: [AppModule.forRoot(config)] });
    for (const [token, value] of overrides) builder.overrideProvider(token).useValue(value);
    const mod = await builder.compile();
    const app = mod.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app, config);
    await app.init();
    return app;
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

export async function waitFor<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  timeoutMs = 5000,
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (ok(v)) return v;
    if (Date.now() - start > timeoutMs) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
}
