import { ConfigError, loadConfig, TURNSTILE_TEST_SECRET_PASS } from '../src/config/app-config';
import { CAPTCHA_OK, PASSWORD, startApp, TestApp } from './app-helpers';

const secrets = {
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  REFRESH_TOKEN_SECRET: 'b'.repeat(32),
  IP_HASH_SECRET: 'c'.repeat(32),
};

describe('config guards (SEC-CAP-03)', () => {
  it('refuses short or missing secrets', () => {
    expect(() => loadConfig({ ...secrets, JWT_ACCESS_SECRET: 'short' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...secrets, IP_HASH_SECRET: undefined })).toThrow(ConfigError);
  });

  it('production refuses the Turnstile test key, missing mail provider and missing URLs', () => {
    const prod = {
      ...secrets,
      NODE_ENV: 'production',
      APP_URL: 'https://short.example',
      API_URL: 'https://short.example',
      MAIL_PROVIDER: 'console',
    };
    expect(() => loadConfig({ ...prod, TURNSTILE_SECRET: TURNSTILE_TEST_SECRET_PASS })).toThrow(
      /test key/,
    );
    expect(() => loadConfig({ ...prod, TURNSTILE_SECRET: undefined })).toThrow(ConfigError);
    expect(() =>
      loadConfig({ ...prod, TURNSTILE_SECRET: 'real-secret', MAIL_PROVIDER: undefined }),
    ).toThrow(/MAIL_PROVIDER/);
    expect(() =>
      loadConfig({ ...prod, TURNSTILE_SECRET: 'real-secret', MAIL_PROVIDER: 'memory' }),
    ).toThrow(/tests only/);
    expect(() =>
      loadConfig({ ...prod, TURNSTILE_SECRET: 'real-secret', APP_URL: undefined }),
    ).toThrow(/APP_URL/);
    expect(loadConfig({ ...prod, TURNSTILE_SECRET: 'real-secret' }).isProduction).toBe(true);
  });

  it('trust proxy is off unless configured', () => {
    expect(loadConfig(secrets).trustProxy).toBe(false);
    expect(loadConfig({ ...secrets, TRUST_PROXY: '1' }).trustProxy).toBe(1);
  });
});

describe('X-Forwarded-For is ignored by default (SEC-BF-03)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp({ config: { trustProxy: false } });
  });
  afterAll(async () => t?.close());

  it('a spoofed header per request does not reset the 10/min auth limit', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await t.http
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', `198.51.100.${i}`)
        .send({ email: `x${i}@example.test`, password: 'whatever 123' });
      codes.push(res.status);
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});

describe('Redis down: auth is fail-closed (§9.8)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp({ redisDown: true });
  });
  afterAll(async () => t?.close());

  it.each([
    ['/api/v1/auth/login', { email: 'a@example.test', password: PASSWORD }],
    [
      '/api/v1/auth/register',
      { email: 'b@example.test', password: PASSWORD, name: 'B', captchaToken: CAPTCHA_OK },
    ],
    ['/api/v1/auth/forgot-password', { email: 'a@example.test', captchaToken: CAPTCHA_OK }],
  ])('%s → 503 SERVICE_UNAVAILABLE quickly, nothing written', async (path, body) => {
    const started = Date.now();
    const res = await t.http.post(path).send(body);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      error: { code: 'SERVICE_UNAVAILABLE', message: expect.any(String) },
    });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(await t.db.m.User.countDocuments({})).toBe(0);
  });
});
