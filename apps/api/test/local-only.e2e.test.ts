/**
 * LOCAL_ONLY_MODE: CAPTCHA and Safe Browsing off for trying the app on its own machine. What matters
 * here is that it can never run, or answer, as a public site.
 */
import { randomBytes } from 'node:crypto';
import { TurnstileVerifier } from '../src/captcha/captcha';
import { isLocalRequest } from '../src/common/local-only';
import { AppConfig, loadConfig } from '../src/config/app-config';
import {
  NoopSafeBrowsingClient,
  safeBrowsingProvider,
} from '../src/links/url-safety/safe-browsing';
import { signUp, startApp, TestApp } from './app-helpers';

const local = {
  NODE_ENV: 'production',
  LOCAL_ONLY_MODE: 'true',
  APP_URL: 'http://127.0.0.1:3480',
  API_URL: 'http://127.0.0.1:3480',
  MAIL_PROVIDER: 'console',
  JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
  REFRESH_TOKEN_SECRET: randomBytes(32).toString('hex'),
  IP_HASH_SECRET: randomBytes(32).toString('hex'),
};
const full = {
  ...local,
  LOCAL_ONLY_MODE: '',
  APP_URL: 'https://short.example',
  API_URL: 'https://short.example',
  TURNSTILE_SECRET: 'not-a-real-secret',
  SAFE_BROWSING_API_KEY: 'not-a-real-key',
};

describe('LOCAL_ONLY_MODE config', () => {
  it('is off unless it is exactly "true"', () => {
    expect(loadConfig(full).localOnly).toBe(false);
    expect(loadConfig({ ...full, LOCAL_ONLY_MODE: 'false' }).localOnly).toBe(false);
    expect(() => loadConfig({ ...full, LOCAL_ONLY_MODE: '1' })).toThrow(/LOCAL_ONLY_MODE/);
    expect(() => loadConfig({ ...full, TURNSTILE_SECRET: '' })).toThrow(/TURNSTILE_SECRET/);
    expect(() => loadConfig({ ...full, SAFE_BROWSING_API_KEY: '' })).toThrow(/SAFE_BROWSING/);
  });

  it('starts without the two keys, ignores leftovers and listens on 127.0.0.1', () => {
    const keys = { TURNSTILE_SECRET: 'CHANGE_ME', SAFE_BROWSING_API_KEY: 'CHANGE_ME' };
    const c = loadConfig({ ...local, ...keys });
    expect(c).toMatchObject({ localOnly: true, turnstileSecret: null, safeBrowsingApiKey: null });
    expect(c.host).toBe('127.0.0.1');
    expect(loadConfig({ ...local, NODE_ENV: 'development' }).host).toBe('127.0.0.1');
  });

  it.each([
    ['APP_URL', 'https://short.example'],
    ['API_URL', 'https://short.example'],
    ['APP_URL', 'http://127.0.0.1.short.example'],
    ['API_HOST', '0.0.0.0'],
    ['API_HOST', '192.168.1.5'],
  ])('refuses to start with %s=%s', (name, value) => {
    expect(() => loadConfig({ ...local, [name]: value })).toThrow(new RegExp(name));
  });
});

describe('example values', () => {
  it.each([
    'TURNSTILE_SECRET',
    'SAFE_BROWSING_API_KEY',
    'JWT_ACCESS_SECRET',
    'MONGODB_URI',
    'REDIS_URL',
  ])('refuses %s=CHANGE_ME', (name) => {
    const value = `x://:CHANGE_ME@127.0.0.1/${'x'.repeat(32)}`;
    expect(() => loadConfig({ ...full, [name]: value })).toThrow(`${name} still has`);
  });
});

describe('protections', () => {
  const verify = (c: Partial<AppConfig>) =>
    new TurnstileVerifier(c as AppConfig).verify('any', '127.0.0.1', 'login');

  it('CAPTCHA passes only in local-only mode, and asks nobody', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    expect(await verify(loadConfig(local))).toBe(true);
    expect(
      await verify({ turnstileSecret: null, localOnly: false, publicWithoutKeys: false }),
    ).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('Safe Browsing is off only in local-only mode', () => {
    expect(safeBrowsingProvider.useFactory(loadConfig(local))).toBeInstanceOf(
      NoopSafeBrowsingClient,
    );
    expect(safeBrowsingProvider.useFactory(loadConfig(full))).not.toBeInstanceOf(
      NoopSafeBrowsingClient,
    );
  });
});

describe('isLocalRequest', () => {
  it.each([
    [{ host: '127.0.0.1:4480' }, true],
    [{ host: 'localhost' }, true],
    [{ host: '[::1]:4480' }, true],
    [{ host: '127.0.0.1:4480', 'x-forwarded-host': '127.0.0.1:3480' }, true],
    [{ host: '127.0.0.1:4480', 'x-forwarded-host': 'short.example' }, false],
    [{ host: '127.0.0.1:4480', 'x-forwarded-host': '127.0.0.1, short.example' }, false],
    [{ host: 'short.example' }, false],
    [{ host: '127.0.0.1.short.example' }, false],
    [{ host: '192.168.1.5:3480' }, false],
    [{}, false],
    [{ host: '127.0.0.1', 'cf-ray': 'x' }, false],
    [{ host: '127.0.0.1', 'cf-connecting-ip': '203.0.113.9' }, false],
  ])('%j -> %s', (headers, expected) => expect(isLocalRequest(headers)).toBe(expected));
});

describe('requests', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp({ config: { localOnly: true } });
  });
  afterAll(async () => t?.close());

  it('works locally; API, sign-up and short links refuse a public visitor', async () => {
    const { accessToken } = await signUp(t, 'local@example.test');
    const made = await t.http
      .post('/api/v1/links')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ originalUrl: 'https://example.com/a', alias: 'local-one' });
    expect(made.status).toBe(201);
    const link = '/api/v1/r/local-one';
    expect((await t.http.get(link)).status).toBe(302);
    for (const headers of [{ 'X-Forwarded-Host': 'short.example' }, { 'CF-Ray': 'abc' }]) {
      for (const path of [link, '/api/v1/health']) {
        const res = await t.http.get(path).set(headers);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
        expect(res.headers['cache-control']).toBe('no-store');
      }
      expect((await t.http.post('/api/v1/auth/register').set(headers).send({})).status).toBe(403);
    }
  });
});
