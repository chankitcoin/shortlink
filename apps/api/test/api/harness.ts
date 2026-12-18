/**
 * Harness for API tests (Supertest) written from the contract in docs/ARCHITECTURE.md §5, §9, §10
 * and docs/openapi.yaml, before the Auth/Links/Redirect code exists.
 *
 * The suites run when the app entry points exist (see README.md "Seams"):
 *   src/app.module.ts  -> AppModule.forRoot(config?)
 *   src/app.setup.ts   -> configureApp(app, config)  (prefix, pipes, filters, cookies, helmet, CORS)
 * Endpoints that are not built yet (redirect, health) are detected from src/ and skipped.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import mongoose, { Connection } from 'mongoose';
import request from 'supertest';
import { ERROR_CODES } from '@shortlink/shared';
import type { CaptchaVerifier } from '../../src/captcha/captcha';
import { Infra, InfraOptions, redisCmd, startInfra } from './infra';

const SRC = path.resolve(__dirname, '../../src');
const has = (rel: string) => fs.existsSync(path.join(SRC, `${rel}.ts`));

function srcMatches(re: RegExp): boolean {
  const walk = (dir: string): boolean =>
    fs.readdirSync(dir, { withFileTypes: true }).some((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return walk(p);
      return e.name.endsWith('.ts') && re.test(fs.readFileSync(p, 'utf8'));
    });
  return fs.existsSync(SRC) && walk(SRC);
}

export const API_PREFIX = '/api/v1';
/** Redirect route on the API (ARCHITECTURE §5 `GET /r/:code`). Override if the prefix decision changes. */
export const REDIRECT_BASE = process.env.API_TEST_REDIRECT_BASE ?? `${API_PREFIX}/r`;
/** Phase gate: endpoints delivered in phase 3 (stats, QR) are tested from API_TEST_PHASE=3 (now the default). */
export const PHASE = Number(process.env.API_TEST_PHASE ?? 3);

export const APP_URL = 'https://short.macdev.online';
export const CAPTCHA_OK = 'test-captcha-pass';
export const CAPTCHA_BAD = 'test-captcha-fail';
export const PASSWORD = 'correct-horse-9';

export const appReady = has('app.module') && has('app.setup');

/**
 * Endpoints that come later (Phum: redirect + health). Found by their controller in src/;
 * API_TEST_FEATURES=all forces them on (to see the failures of a half-built feature).
 */
const forceAll = process.env.API_TEST_FEATURES === 'all';
export const FEATURES = {
  redirect: forceAll || srcMatches(/@Controller\(\s*['"`]r['"`]\s*\)/),
  health: forceAll || srcMatches(/@Controller\(\s*['"`]health['"`]\s*\)/),
};
/** `it` when the feature exists, else `it.skip`. */
export const itIf = (on: boolean) => (on ? it : it.skip);
let warned = false;
/** `describe` when the app exists, otherwise `describe.skip` (with one notice). */
export function describeApi(name: string, fn: () => void, enabled = true): void {
  if (!appReady && !warned) {
    warned = true;
    console.warn(
      '[api tests] skipped: src/app.module.ts or src/app.setup.ts not found yet (see test/api/README.md)',
    );
  }
  (appReady && enabled ? describe : describe.skip)(name, fn);
}

/* ----------------------------- fakes for external services ----------------------------- */

export interface SentMail {
  to: string;
  subject: string;
  text: string;
  /** 'verify-email' | 'password-reset' | 'duplicate-signup' (MailMessage.kind) */
  kind?: string;
  html?: string;
}

/** Replaces MailService. Keeps every message so tests can read verification/reset links. */
export class FakeMail {
  outbox: SentMail[] = [];
  async send(msg: SentMail): Promise<void> {
    this.outbox.push(msg);
  }
  to(email: string): SentMail[] {
    return this.outbox.filter((m) => m.to.toLowerCase() === email.toLowerCase());
  }
  /** The `token` query parameter of the newest mail to `email` (optionally matching a subject/body regex). */
  lastToken(email: string, match?: RegExp): string {
    const mails = this.to(email).filter(
      (m) => !match || match.test(`${m.kind ?? ''}\n${m.subject}\n${m.text}`),
    );
    const last = mails[mails.length - 1];
    if (!last) throw new Error(`no mail to ${email}${match ? ` matching ${match}` : ''}`);
    const found = /[?&]token=([A-Za-z0-9._~-]+)/.exec(`${last.text}\n${last.html ?? ''}`);
    if (!found) throw new Error(`mail to ${email} has no ?token= link`);
    return found[1]!;
  }
}

/** Replaces the Turnstile verifier. */
export class FakeCaptcha {
  calls: string[] = [];
  verify: CaptchaVerifier['verify'] = async (token) => {
    this.calls.push(token);
    return token === CAPTCHA_OK;
  };
}

/** Replaces the Google Safe Browsing client. */
export class FakeSafeBrowsing {
  unsafeHosts = new Set(['malware.test']);
  down = false;
  /** `down` = Google did not answer: the real client returns 'unavailable' (never throws). */
  async check(url: string): Promise<'safe' | 'unsafe' | 'unavailable'> {
    if (this.down) return 'unavailable';
    const host = new URL(url).hostname;
    return [...this.unsafeHosts].some((h) => host === h || host.endsWith(`.${h}`))
      ? 'unsafe'
      : 'safe';
  }
}

/** Replaces DNS resolution used by the URL check (SSRF). Unknown names resolve to a public IP. */
export class FakeDns {
  records = new Map<string, string[]>([
    ['internal.test', ['10.0.0.5']],
    ['loopback.test', ['127.0.0.1']],
    ['metadata.test', ['169.254.169.254']],
    ['mixed.test', ['93.184.216.34', '192.168.1.10']],
    ['v6local.test', ['fd00::1']],
  ]);
  async resolve(hostname: string): Promise<string[]> {
    return this.records.get(hostname.toLowerCase().replace(/\.$/, '')) ?? ['93.184.216.34'];
  }
}

/**
 * Provider seams the app must expose (class tokens). Paths are relative to src/.
 * If Boss/Phum pick other names, change them here only.
 */
export const SEAMS = {
  mail: { file: 'mail/mail.service', exportName: 'MailService' },
  captcha: { file: 'captcha/captcha', exportName: 'CaptchaVerifier' },
  safeBrowsing: { file: 'links/url-safety/safe-browsing', exportName: 'SafeBrowsingClient' },
  dns: { file: 'links/url-safety/dns-resolver', exportName: 'DnsResolver' },
} as const;

/** Domains in the app's URL_BLOCKLIST during tests (API-LNK-10, SEC-SSRF-07). */
export const BLOCKLIST = ['bad.test', 'xn--bcher-kva.test'];

function loadExport(file: string, exportName: string): unknown {
  if (!has(file)) throw new Error(`seam missing: src/${file}.ts (export ${exportName})`);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(path.join(SRC, file)) as Record<string, unknown>;
  if (!mod[exportName]) throw new Error(`seam missing: ${exportName} in src/${file}.ts`);
  return mod[exportName];
}

/* ----------------------------------- the app context ----------------------------------- */

export interface ApiContext {
  app: INestApplication;
  http: ReturnType<typeof request>;
  infra: Infra;
  /** Raw driver connection to the same DB, for assertions only (bypasses Mongoose plugins). */
  db: Connection;
  mail: FakeMail;
  captcha: FakeCaptcha;
  safeBrowsing: FakeSafeBrowsing;
  dns: FakeDns;
  /** Clear all data, Redis (rate limits, cache, queues) and fakes. */
  reset(): Promise<void>;
  /** Clear Redis only (rate-limit counters and redirect cache). */
  flushRedis(): Promise<void>;
  close(): Promise<void>;
}

export interface ApiOptions extends InfraOptions {
  /** Extra env for the app (e.g. APP_URL/API_URL of the E2E web server). Fake values only. */
  env?: Record<string, string>;
}

export async function startApi(opts: ApiOptions = {}): Promise<ApiContext> {
  const infra = await startInfra(opts);
  // Fake values only (never real secrets). The app also reads MONGODB_URI/REDIS_URL from env.
  const env = {
    NODE_ENV: 'test',
    MONGODB_URI: infra.mongoUri,
    REDIS_URL: infra.redisUrl,
    JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef',
    REFRESH_TOKEN_SECRET: 'test-refresh-secret-0123456789abcdef',
    IP_HASH_SECRET: 'test-ip-hash-secret-0123456789abcdef',
    TURNSTILE_SECRET: '1x0000000000000000000000000000000AA',
    MAIL_PROVIDER: 'memory',
    URL_BLOCKLIST: BLOCKLIST.join(','),
    APP_URL,
    API_URL: APP_URL,
    ...opts.env,
  };
  Object.assign(process.env, env);

  const mail = new FakeMail();
  const captcha = new FakeCaptcha();
  const safeBrowsing = new FakeSafeBrowsing();
  const dns = new FakeDns();

  /* eslint-disable @typescript-eslint/no-require-imports -- the app may not exist yet, so load it lazily */
  const { AppModule } = require(path.join(SRC, 'app.module')) as {
    AppModule: { forRoot(config?: unknown): unknown };
  };
  const { configureApp } = require(path.join(SRC, 'app.setup')) as {
    configureApp: (app: INestApplication, config: unknown) => void;
  };
  const { loadConfig } = require(path.join(SRC, 'config/app-config')) as {
    loadConfig: (e: NodeJS.ProcessEnv) => unknown;
  };
  /* eslint-enable @typescript-eslint/no-require-imports */

  const config = loadConfig({ ...process.env, ...env });
  const builder = Test.createTestingModule({ imports: [AppModule.forRoot(config) as never] })
    .overrideProvider(loadExport(SEAMS.mail.file, SEAMS.mail.exportName))
    .useValue(mail)
    .overrideProvider(loadExport(SEAMS.captcha.file, SEAMS.captcha.exportName))
    .useValue(captcha)
    .overrideProvider(loadExport(SEAMS.safeBrowsing.file, SEAMS.safeBrowsing.exportName))
    .useValue(safeBrowsing)
    .overrideProvider(loadExport(SEAMS.dns.file, SEAMS.dns.exportName))
    .useValue(dns);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ bodyParser: false, logger: ['error'] });
  configureApp(app, config);
  await app.init();

  const db = await mongoose.createConnection(infra.mongoUri).asPromise();
  const http = request(app.getHttpServer());

  const flushRedis = async () => {
    await redisCmd(infra.redisUrl, ['FLUSHALL']);
  };

  return {
    app,
    http,
    infra,
    db,
    mail,
    captcha,
    safeBrowsing,
    dns,
    flushRedis,
    async reset() {
      const cols = await db.db!.collections();
      await Promise.all(
        cols.filter((c) => !c.collectionName.startsWith('system.')).map((c) => c.deleteMany({})),
      );
      await flushRedis().catch(() => undefined);
      mail.outbox = [];
      captcha.calls = [];
      safeBrowsing.down = false;
      safeBrowsing.unsafeHosts = new Set(['malware.test']);
    },
    async close() {
      await app.close().catch(() => undefined);
      await db.close().catch(() => undefined);
      await infra.stop();
    },
  };
}

/* --------------------------------------- helpers --------------------------------------- */

export const api = (p: string) => `${API_PREFIX}${p}`;
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

type Res = request.Response;

/** Status + `{ error: { code, message } }` with a known code and no internals leaked. */
export function expectError(res: Res, status: number | number[], code: string): void {
  const statuses = Array.isArray(status) ? status : [status];
  const req = (res as unknown as { req?: { method?: string; path?: string } }).req;
  const ctx = `${req?.method} ${req?.path} -> ${res.status} ${JSON.stringify(res.body)}`;
  if (!statuses.includes(res.status)) throw new Error(`expected ${statuses.join('|')}: ${ctx}`);
  expect(ERROR_CODES as readonly string[]).toContain(code);
  expect(res.body?.error?.code).toBe(code);
  expect(typeof res.body.error.message).toBe('string');
  expectNoLeak(res);
}

/** No stack traces, Mongo/Mongoose internals or secrets in a response. */
export function expectNoLeak(res: Res): void {
  const text = typeof res.text === 'string' ? res.text : JSON.stringify(res.body ?? '');
  expect(text).not.toMatch(/\bat \S+ \(.*:\d+:\d+\)|E11000|MongoServerError|CastError|Mongoose/);
  expect(text).not.toMatch(/passwordHash|tokenHash|\$argon2/);
}

/** Value of the refresh_token cookie set by a response, or null. */
export function refreshCookie(res: Res): string | null {
  const raw = res.headers['set-cookie'] as unknown as string[] | string | undefined;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const c = list.find((s) => s.startsWith('refresh_token='));
  if (!c) return null;
  const value = c.split(';')[0]!.slice('refresh_token='.length);
  return value || null;
}

export function rawRefreshCookieHeader(res: Res): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | string | undefined;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.find((s) => s.startsWith('refresh_token='));
}

/** Sends the refresh cookie explicitly (Secure cookies are not replayed by superagent over http). */
export const withCookie = (value: string) => ({ Cookie: `refresh_token=${value}` });

let seq = 0;
export const uniqueEmail = (tag = 'user') => `${tag}.${Date.now()}.${++seq}@example.test`;

export interface TestUser {
  id: string;
  email: string;
  password: string;
  accessToken: string;
  refresh: string;
}

export async function register(
  ctx: ApiContext,
  body: Partial<{ email: string; password: string; name: string; captchaToken: string }> = {},
): Promise<Res> {
  return ctx.http.post(api('/auth/register')).send({
    email: uniqueEmail(),
    password: PASSWORD,
    name: 'Test User',
    captchaToken: CAPTCHA_OK,
    ...body,
  });
}

export async function login(ctx: ApiContext, email: string, password = PASSWORD): Promise<Res> {
  return ctx.http.post(api('/auth/login')).send({ email, password });
}

/** Register, (optionally) verify via the mailed token, log in. Clears rate limits afterwards. */
export async function createUser(
  ctx: ApiContext,
  opts: { verified?: boolean; email?: string; password?: string } = {},
): Promise<TestUser> {
  const email = opts.email ?? uniqueEmail();
  const password = opts.password ?? PASSWORD;
  const reg = await register(ctx, { email, password });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${reg.text}`);
  if (opts.verified !== false) {
    const token = ctx.mail.lastToken(email, /^verify-email/);
    const v = await ctx.http.post(api('/auth/verify-email')).send({ token, password });
    if (v.status !== 204) throw new Error(`verify failed: ${v.status} ${v.text}`);
  }
  const res = await login(ctx, email, password);
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${res.text}`);
  await ctx.flushRedis();
  return {
    id: res.body.user.id,
    email,
    password,
    accessToken: res.body.accessToken,
    refresh: refreshCookie(res)!,
  };
}

export async function createLink(
  ctx: ApiContext,
  user: TestUser,
  body: Record<string, unknown>,
): Promise<Res> {
  return ctx.http.post(api('/links')).set(bearer(user.accessToken)).send(body);
}

/** Create a link and fail loudly if it is not 201. */
export async function mustCreateLink(
  ctx: ApiContext,
  user: TestUser,
  body: Record<string, unknown> = {},
): Promise<{ id: string; code: string; shortUrl: string; originalUrl: string; status: string }> {
  const res = await createLink(ctx, user, { originalUrl: 'https://example.com/page', ...body });
  if (res.status !== 201) throw new Error(`createLink failed: ${res.status} ${res.text}`);
  return res.body.link;
}

export const redirect = (ctx: ApiContext, code: string) =>
  ctx.http.get(`${REDIRECT_BASE}/${encodeURIComponent(code)}`).redirects(0);

/** Poll until `fn` returns a truthy value (for async workers), or fail after `timeoutMs`. */
export async function eventually<T>(
  fn: () => Promise<T>,
  timeoutMs = 10_000,
): Promise<NonNullable<T>> {
  const end = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v as NonNullable<T>;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`condition not met in ${timeoutMs} ms${last ? `: ${String(last)}` : ''}`);
}
