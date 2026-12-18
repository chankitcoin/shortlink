/**
 * PUBLIC_WITHOUT_KEYS: the owner opened the site without CAPTCHA and Safe Browsing, and MAIL_PROVIDER=none:
 * no email at all. What is left to protect the site are the limits per IP, so those are tested here.
 */
import { randomBytes } from 'node:crypto';
import { TurnstileVerifier } from '../src/captcha/captcha';
import { AppConfig, loadConfig } from '../src/config/app-config';
import {
  NoopSafeBrowsingClient,
  safeBrowsingProvider,
} from '../src/links/url-safety/safe-browsing';
import { PUBLIC_LIMITS } from '../src/rate-limit/public-limits';
import { CAPTCHA_OK, nextIp, PASSWORD, signUp, startApp, TestApp } from './app-helpers';

const open = {
  NODE_ENV: 'production',
  PUBLIC_WITHOUT_KEYS: 'true',
  APP_URL: 'https://short.example',
  API_URL: 'https://short.example',
  MAIL_PROVIDER: 'none',
  TRUST_PROXY: 'loopback',
  JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
  REFRESH_TOKEN_SECRET: randomBytes(32).toString('hex'),
  IP_HASH_SECRET: randomBytes(32).toString('hex'),
};

describe('PUBLIC_WITHOUT_KEYS config', () => {
  it('starts on a public address without the two keys, and ignores leftovers', () => {
    const c = loadConfig({ ...open, TURNSTILE_SECRET: 'CHANGE_ME', SAFE_BROWSING_API_KEY: 'x' });
    expect(c).toMatchObject({
      publicWithoutKeys: true,
      localOnly: false,
      turnstileSecret: null,
      safeBrowsingApiKey: null,
      mailProvider: 'none',
    });
  });

  it('is never on by accident: without it the keys stay required', () => {
    for (const value of ['', 'false']) {
      expect(() => loadConfig({ ...open, PUBLIC_WITHOUT_KEYS: value })).toThrow(/TURNSTILE_SECRET/);
    }
    for (const value of ['1', 'TRUE', 'yes']) {
      expect(() => loadConfig({ ...open, PUBLIC_WITHOUT_KEYS: value })).toThrow(
        /PUBLIC_WITHOUT_KEYS must be/,
      );
    }
  });

  it.each([
    ['LOCAL_ONLY_MODE', 'true', /cannot both/],
    ['MAIL_PROVIDER', 'console', /MAIL_PROVIDER=console/],
    ['TRUST_PROXY', '', /TRUST_PROXY/],
    ['TRUST_PROXY', '0', /TRUST_PROXY/],
    ['APP_URL', 'http://short.example', /APP_URL/],
  ])('refuses to start with %s=%j', (name, value, message) => {
    expect(() => loadConfig({ ...open, [name]: value })).toThrow(message);
  });

  it('CAPTCHA passes and Safe Browsing is off, without asking anybody', async () => {
    const config: AppConfig = loadConfig(open);
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    expect(await new TurnstileVerifier(config).verify('any', '203.0.113.1', 'register')).toBe(true);
    expect(safeBrowsingProvider.useFactory(config)).toBeInstanceOf(NoopSafeBrowsingClient);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('open without keys and without email', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp({
      config: { publicWithoutKeys: true, turnstileSecret: null, mailProvider: 'none' },
    });
  });
  afterAll(async () => t?.close());

  const register = (ip: string, email: string) =>
    t.http
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({ email, password: PASSWORD, name: 'Test', captchaToken: CAPTCHA_OK });
  const link = (ip: string, accessToken: string, n: number | string) =>
    t.http
      .post('/api/v1/links')
      .set('X-Forwarded-For', ip)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ originalUrl: `https://example.com/${n}` });

  it('answers a visitor who comes through Cloudflare, and health says what is off', async () => {
    const res = await t.http
      .get('/api/v1/health')
      .set({ 'X-Forwarded-Host': 'short.example', 'CF-Ray': 'abc' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', captcha: 'off', email: 'off' });
  });

  it('sign-up: limited per IP, also within one IPv6 /64, other networks are not affected', async () => {
    const ip = nextIp();
    const limit = PUBLIC_LIMITS.register[0].limit;
    for (let i = 0; i < limit; i++) expect((await register(ip, `a${i}@x.test`)).status).toBe(201);
    const refused = await register(ip, 'over@x.test');
    expect(refused.status).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect((await register(nextIp(), 'over@x.test')).status).toBe(201);

    for (let i = 0; i < limit; i++) {
      expect((await register(`2001:db8:1:1::${i + 1}`, `v6-${i}@x.test`)).status).toBe(201);
    }
    expect((await register('2001:db8:1:1:ffff::9', 'v6-over@x.test')).status).toBe(429);
  });

  it('sends no mail, does not ask for verification, and looks the same for a taken address', async () => {
    const { accessToken } = await signUp(t, 'first@x.test', { verify: false });
    expect((await link(nextIp(), accessToken, 'one')).status).toBe(201);

    const fresh = await register(nextIp(), 'second@x.test');
    const taken = await register(nextIp(), 'first@x.test');
    expect([taken.status, Object.keys(taken.body).sort()]).toEqual([
      fresh.status,
      Object.keys(fresh.body).sort(),
    ]);
    expect(t.mail.sent).toHaveLength(0);
  });

  it.each(['forgot-password', 'resend-verification'])('%s says no email is sent', async (path) => {
    const res = await t.http
      .post(`/api/v1/auth/${path}`)
      .set('X-Forwarded-For', nextIp())
      .send({ email: 'first@x.test', captchaToken: CAPTCHA_OK });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('new links: all accounts of one IP share the limit, changing a target counts too', async () => {
    const ip = nextIp();
    const a = await signUp(t, 'share-a@x.test', { verify: false });
    const b = await signUp(t, 'share-b@x.test', { verify: false });
    const limit = PUBLIC_LIMITS.link[0].limit;
    let id = '';
    for (let i = 0; i < limit; i++) {
      const res = await link(ip, i % 2 ? a.accessToken : b.accessToken, i);
      expect(res.status).toBe(201);
      if (i % 2) id = res.body.link.id;
    }
    expect((await link(ip, a.accessToken, 'over')).status).toBe(429);
    const patch = (body: object) =>
      t.http
        .patch(`/api/v1/links/${id}`)
        .set('X-Forwarded-For', ip)
        .set('Authorization', `Bearer ${a.accessToken}`)
        .send(body);
    expect((await patch({ originalUrl: 'https://example.com/changed' })).status).toBe(429);
    expect((await patch({ title: 'only the title' })).status).toBe(200);
    expect((await link(nextIp(), a.accessToken, 'elsewhere')).status).toBe(201);
  });
});

describe('email on again', () => {
  it('a normal site still asks for verification and has no extra sign-up limit', async () => {
    const t = await startApp();
    try {
      const { accessToken } = await signUp(t, 'normal@x.test', { verify: false });
      const res = await t.http
        .post('/api/v1/links')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ originalUrl: 'https://example.com/' });
      expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
      const ip = nextIp();
      for (let i = 0; i <= PUBLIC_LIMITS.register[0].limit; i++) {
        const reg = await t.http
          .post('/api/v1/auth/register')
          .set('X-Forwarded-For', ip)
          .send({
            email: `n${i}@x.test`,
            password: PASSWORD,
            name: 'Test',
            captchaToken: CAPTCHA_OK,
          });
        expect(reg.status).toBe(201);
      }
    } finally {
      await t.close();
    }
  });
});
