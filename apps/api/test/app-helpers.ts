import 'reflect-metadata';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { RedisMemoryServer } from 'redis-memory-server';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AppConfig, loadConfig } from '../src/config/app-config';
import { CaptchaVerifier } from '../src/captcha/captcha';
import { InMemoryMailService } from '../src/mail/mail.service';
import { REDIS } from '../src/redis/redis.tokens';
import { DnsNotFoundError, DnsResolver } from '../src/links/url-safety/dns-resolver';
import { SafeBrowsingClient, SafetyVerdict } from '../src/links/url-safety/safe-browsing';
import { startTestDb, TestDb } from './helpers';

export const CAPTCHA_OK = 'captcha-ok';
export const APP_URL = 'https://short.test';

/** Fake Turnstile: only CAPTCHA_OK passes. No test ever calls Cloudflare. */
export class FakeCaptcha extends CaptchaVerifier {
  async verify(token: string): Promise<boolean> {
    return token === CAPTCHA_OK;
  }
}

export const PUBLIC_IP = '93.184.216.34';

/**
 * Fake DNS: `records` wins, `*.nxdomain.test` does not exist, hosts in `failing` time out,
 * everything else resolves to a public address. Records every lookup in `calls`.
 */
export class FakeDns extends DnsResolver {
  records = new Map<string, string[]>();
  failing = new Set<string>();
  calls: string[] = [];

  async resolve(host: string): Promise<string[]> {
    this.calls.push(host);
    if (this.failing.has(host)) throw new Error('DNS lookup timed out');
    const hit = this.records.get(host);
    if (hit) return hit;
    if (host.endsWith('.nxdomain.test')) throw new DnsNotFoundError(host);
    return [PUBLIC_IP];
  }
}

/** Fake Safe Browsing: verdict by host name, default 'safe'. Never calls Google. */
export class FakeSafeBrowsing extends SafeBrowsingClient {
  verdicts = new Map<string, SafetyVerdict>();
  calls: string[] = [];

  async check(url: string): Promise<SafetyVerdict> {
    this.calls.push(url);
    return this.verdicts.get(new URL(url).hostname) ?? 'safe';
  }
}

/** A local port with nothing listening, to simulate "Redis is down". */
export async function deadPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => (typeof addr === 'object' && addr ? resolve(addr.port) : reject()));
    });
  });
}

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ...loadConfig({
      NODE_ENV: 'test',
      APP_URL,
      API_URL: APP_URL,
      JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
      REFRESH_TOKEN_SECRET: randomBytes(32).toString('hex'),
      IP_HASH_SECRET: randomBytes(32).toString('hex'),
      MAIL_PROVIDER: 'memory',
    }),
    ...overrides,
  };
}

export interface TestApp {
  app: INestApplication;
  http: ReturnType<typeof request>;
  db: TestDb;
  redis: Redis;
  mail: InMemoryMailService;
  config: AppConfig;
  dns: FakeDns;
  safeBrowsing: FakeSafeBrowsing;
  close(): Promise<void>;
}

/**
 * Real Nest app + real HTTP stack on a private in-memory mongod and redis-server.
 * MONGODB_URI/REDIS_URL from the outer environment are overwritten, never used.
 */
export async function startApp(
  opts: { redisDown?: boolean; config?: Partial<AppConfig> } = {},
): Promise<TestApp> {
  const db = await startTestDb();
  let redisServer: RedisMemoryServer | null = null;
  let redisUrl: string;
  if (opts.redisDown) {
    redisUrl = `redis://127.0.0.1:${await deadPort()}`;
  } else {
    redisServer = await RedisMemoryServer.create({ instance: { ip: '127.0.0.1' } });
    redisUrl = `redis://127.0.0.1:${await redisServer.getPort()}`;
  }
  process.env.MONGODB_URI = db.uri;
  process.env.REDIS_URL = redisUrl;

  // Tests trust X-Forwarded-For from loopback so each case can act as its own client IP.
  const config = testConfig({ trustProxy: 'loopback', urlBlocklist: ['bad.test'], ...opts.config });
  const dns = new FakeDns();
  const safeBrowsing = new FakeSafeBrowsing();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
    .overrideProvider(CaptchaVerifier)
    .useClass(FakeCaptcha)
    .overrideProvider(DnsResolver)
    .useValue(dns)
    .overrideProvider(SafeBrowsingClient)
    .useValue(safeBrowsing)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    logger: ['error'],
  });
  configureApp(app, config);
  await app.init();

  const redis = app.get<Redis>(REDIS);
  if (!opts.redisDown) await waitReady(redis);

  return {
    app,
    http: request(app.getHttpServer()),
    db,
    redis,
    mail: app.get(InMemoryMailService),
    config,
    dns,
    safeBrowsing,
    async close() {
      await app.close();
      await db.stop();
      if (redisServer) await redisServer.stop();
    },
  };
}

async function waitReady(redis: Redis): Promise<void> {
  if (redis.status === 'ready') return;
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('redis not ready')), 10_000);
    redis.once('ready', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

/** Pulls the token out of the link in the last mail of that kind. */
export function tokenFromMail(
  mail: InMemoryMailService,
  to: string,
  kind: 'verify-email' | 'password-reset',
): string {
  const m = mail.lastTo(to, kind);
  if (!m) throw new Error(`no ${kind} mail to ${to}`);
  const match = /token=([A-Za-z0-9_-]+)/.exec(m.text);
  if (!match?.[1]) throw new Error('no token in mail');
  return match[1];
}

/** Reads `refresh_token` from Set-Cookie (cookies are Secure, so supertest won't resend them itself). */
export function refreshCookie(res: request.Response): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const line = raw?.find((c) => c.startsWith('refresh_token='));
  if (!line) return undefined;
  return line.split(';')[0]?.slice('refresh_token='.length);
}

export function setCookieLine(res: request.Response): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith('refresh_token='));
}

let ipCounter = 1;
/** Fresh client IP per call, so the 10/min auth limit only trips where a test wants it. */
export function nextIp(): string {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

export const PASSWORD = 'correct horse battery';

/** Register + verify (optional) + login. Returns access token and refresh cookie. */
export async function signUp(
  t: TestApp,
  email: string,
  opts: { verify?: boolean } = { verify: true },
): Promise<{ accessToken: string; refresh: string; userId: string }> {
  const ip = nextIp();
  const reg = await t.http
    .post('/api/v1/auth/register')
    .set('X-Forwarded-For', ip)
    .send({ email, password: PASSWORD, name: 'Test', captchaToken: CAPTCHA_OK });
  if (reg.status !== 201) throw new Error(`register ${reg.status} ${JSON.stringify(reg.body)}`);
  if (opts.verify !== false) {
    const token = tokenFromMail(t.mail, email, 'verify-email');
    const v = await t.http
      .post('/api/v1/auth/verify-email')
      .set('X-Forwarded-For', ip)
      .send({ token, password: PASSWORD });
    if (v.status !== 204) throw new Error(`verify ${v.status}`);
  }
  const login = await t.http
    .post('/api/v1/auth/login')
    .set('X-Forwarded-For', ip)
    .send({ email, password: PASSWORD });
  if (login.status !== 200) throw new Error(`login ${login.status} ${JSON.stringify(login.body)}`);
  return {
    accessToken: login.body.accessToken,
    refresh: refreshCookie(login) ?? '',
    userId: login.body.user.id,
  };
}

export type { NestExpressApplication };
