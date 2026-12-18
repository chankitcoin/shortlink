import { ConfigError, loadConfig, TURNSTILE_TEST_SECRET_PASS } from '../src/config/app-config';
import { JwtService } from '@nestjs/jwt';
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
      SAFE_BROWSING_API_KEY: 'test-key-not-real',
    };
    // Cloudflare's third test secret ("already spent") is refused as well.
    expect(() =>
      loadConfig({ ...prod, TURNSTILE_SECRET: '3x0000000000000000000000000000000AA' }),
    ).toThrow(ConfigError);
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
    expect(() =>
      loadConfig({ ...prod, TURNSTILE_SECRET: 'real-secret', SAFE_BROWSING_API_KEY: '' }),
    ).toThrow(/SAFE_BROWSING_API_KEY/);
    expect(loadConfig({ ...prod, TURNSTILE_SECRET: 'real-secret' }).isProduction).toBe(true);
  });

  it('production refuses http URLs, reused secrets and TRUST_PROXY=true', () => {
    const prod = {
      ...secrets,
      NODE_ENV: 'production',
      APP_URL: 'https://short.example',
      API_URL: 'http://api.internal:4000',
      MAIL_PROVIDER: 'console',
      SAFE_BROWSING_API_KEY: 'test-key-not-real',
      TURNSTILE_SECRET: 'real-secret',
    };
    expect(loadConfig(prod).apiUrl).toBe('http://api.internal:4000');
    expect(() => loadConfig({ ...prod, APP_URL: 'http://short.example' })).toThrow(/https/);
    expect(loadConfig({ ...prod, APP_URL: 'http://localhost:3000' }).isProduction).toBe(true);
    expect(() => loadConfig({ ...prod, APP_URL: 'javascript:alert(1)' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...prod, REFRESH_TOKEN_SECRET: secrets.JWT_ACCESS_SECRET })).toThrow(
      /different/,
    );
    expect(() => loadConfig({ ...prod, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/);
    expect(loadConfig({ ...prod, TRUST_PROXY: '2' }).trustProxy).toBe(2);
  });

  it('a wrong PORT stops the boot instead of becoming NaN', () => {
    expect(loadConfig({ ...secrets, PORT: '' }).port).toBe(4000);
    expect(() => loadConfig({ ...secrets, PORT: '40o0' })).toThrow(/PORT/);
    expect(() => loadConfig({ ...secrets, PORT: '70000' })).toThrow(/PORT/);
  });

  it('URL_BLOCKLIST is normalised (case, dots, IDN) and junk fails the boot', () => {
    expect(
      loadConfig({ ...secrets, URL_BLOCKLIST: ' Bad.Example , .evil.example., bücher.test' })
        .urlBlocklist,
    ).toEqual(['bad.example', 'evil.example', 'xn--bcher-kva.test']);
    for (const junk of ['https://x.example', 'a/b', 'localhost', 'user@x.example']) {
      expect(() => loadConfig({ ...secrets, URL_BLOCKLIST: junk })).toThrow(ConfigError);
    }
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

describe('Redis down: link creation is fail-closed (§9.8)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp({ redisDown: true });
  });
  afterAll(async () => t?.close());

  it('POST /links → 503 quickly and no link is written; reading still works', async () => {
    // Login needs Redis, so the user and token are made directly.
    const user = await t.db.m.User.create({
      email: 'down@example.test',
      name: 'Down',
      passwordHash: 'x',
      emailVerified: true,
    });
    const token = await t.app.get(JwtService).signAsync({ sub: String(user._id), typ: 'access' });
    const started = Date.now();
    const res = await t.http
      .post('/api/v1/links')
      .set('Authorization', `Bearer ${token}`)
      .send({ originalUrl: 'https://example.com/' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(Date.now() - started).toBeLessThan(3000);
    expect(await t.db.m.Link.countDocuments({ userId: user._id })).toBe(0);

    const list = await t.http.get('/api/v1/links').set('Authorization', `Bearer ${token}`);
    expect(list.status).toBe(200);

    const link = await t.db.m.Link.create({
      userId: user._id,
      code: 'down-link',
      originalUrl: 'https://example.com/',
    });
    const patch = await t.http
      .patch(`/api/v1/links/${String(link._id)}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ originalUrl: 'https://example.org/' });
    expect(patch.status).toBe(503);
    expect(
      (await t.db.m.Link.findOne({ userId: user._id, _id: link._id }).lean())?.originalUrl,
    ).toBe('https://example.com/');
  });
});
