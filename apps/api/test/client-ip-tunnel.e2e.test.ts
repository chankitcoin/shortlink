/**
 * Client IP behind the production path: visitor → Cloudflare → cloudflared → Next → API, with
 * TRUST_PROXY=loopback. Requests here carry the headers the API gets on that path: Cloudflare
 * appends the visitor's address as the LAST X-Forwarded-For entry (what the visitor sent stays in
 * front of it) and cloudflared and Next pass the header on as it is. The same checks through a real
 * Next server are in apps/web/e2e-full/client-ip.spec.ts.
 */
import { randomBytes } from 'node:crypto';
import { connect, type AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { listen } from '../src/app.setup';
import { loadConfig } from '../src/config/app-config';
import { signUp, startApp, TestApp } from './app-helpers';

const secrets = {
  JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
  REFRESH_TOKEN_SECRET: randomBytes(32).toString('hex'),
  IP_HASH_SECRET: randomBytes(32).toString('hex'),
};
const prod = {
  ...secrets,
  NODE_ENV: 'production',
  APP_URL: 'https://short.example',
  API_URL: 'http://127.0.0.1:4000',
  MAIL_PROVIDER: 'console',
  SAFE_BROWSING_API_KEY: 'test-key-not-real',
  TURNSTILE_SECRET: 'not-a-real-secret',
};

describe('API_HOST', () => {
  it('production listens on 127.0.0.1 unless told otherwise; dev and CI stay as they were', () => {
    expect(loadConfig(prod).host).toBe('127.0.0.1');
    expect(loadConfig({ ...prod, API_HOST: '' }).host).toBe('127.0.0.1');
    expect(loadConfig({ ...prod, API_HOST: '0.0.0.0' }).host).toBe('0.0.0.0');
    expect(loadConfig(secrets).host).toBeUndefined();
    expect(loadConfig({ ...secrets, API_HOST: '::1' }).host).toBe('::1');
  });

  it.each(['http://127.0.0.1', '127.0.0.1:4000', 'short.example'])('refuses %s', (API_HOST) => {
    expect(() => loadConfig({ ...prod, API_HOST })).toThrow(/API_HOST/);
  });
});

const accepts = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect(port, host);
    socket.once('connect', () => resolve(true)).once('error', () => resolve(false));
    socket.once('connect', () => socket.destroy());
  });

/** What Cloudflare sends for a visitor at `ip` who wrote `spoof` into the headers themselves. */
const viaCloudflare = (ip: string, spoof?: string) => ({
  'X-Forwarded-For': spoof ? `${spoof}, ${ip}` : ip,
  'CF-Connecting-IP': ip,
});

describe('client IP with TRUST_PROXY=loopback', () => {
  let t: TestApp;
  beforeAll(async () => {
    const { trustProxy } = loadConfig({ ...prod, TRUST_PROXY: 'loopback' });
    t = await startApp({ config: { trustProxy, host: '127.0.0.1', port: 0 } });
    await listen(t.app, t.config);
  });
  afterAll(async () => t?.close());

  const login = async (headers: Record<string, string>, email = 'nobody@example.test') =>
    (
      await t.http
        .post('/api/v1/auth/login')
        .set(headers)
        .send({ email, password: 'a-wrong-guess-1' })
    ).status;
  const logins = async (headers: (i: number) => Record<string, string>, n: number) => {
    const out: number[] = [];
    for (let i = 0; i < n; i++)
      out.push(await login(headers(i), `n${i}-${Math.random()}@example.test`));
    return out;
  };
  const tenThen429 = [...Array<number>(10).fill(401), 429];

  it('listens on 127.0.0.1 only: the other addresses of this machine do not answer', async () => {
    const { address, port } = t.app.getHttpServer().address() as AddressInfo;
    expect(address).toBe('127.0.0.1');
    expect(await accepts('127.0.0.1', port)).toBe(true);
    const others = Object.values(networkInterfaces())
      .flatMap((list) => list ?? [])
      .filter((a) => !a.internal && a.family === 'IPv4');
    for (const { address: other } of others) expect(await accepts(other, port)).toBe(false);
  });

  it('a new invented X-Forwarded-For per request does not give a new rate limit', async () => {
    expect(await logins((i) => viaCloudflare('203.0.113.1', `198.51.100.${i}`), 11)).toEqual(
      tenThen429,
    );
    // Claiming to be our own proxy does not help either.
    expect(await login(viaCloudflare('203.0.113.1', '198.51.100.99, 127.0.0.1'))).toBe(429);
    // A second visitor is not affected, and naming them does not use up their limit.
    expect(await login(viaCloudflare('203.0.113.2'))).toBe(401);
  });

  it('CF-Connecting-IP is not read at all', async () => {
    const codes = await logins(
      (i) => ({ 'X-Forwarded-For': '203.0.113.3', 'CF-Connecting-IP': `198.51.100.${i}` }),
      11,
    );
    expect(codes).toEqual(tenThen429);
  });

  it('IPv6: one /64 is one visitor, another /64 is another', async () => {
    expect(
      await logins((i) => viaCloudflare(`2001:db8:1:2::${i + 1}`, `2001:db8:${i + 10}::1`), 11),
    ).toEqual(tenThen429);
    expect(await login(viaCloudflare('2001:db8:1:3::1'))).toBe(401);
  });

  it('the login lock follows the real visitor, not the invented address', async () => {
    const email = 'locked@example.test';
    const key = async () => (await t.redis.keys('lock:login:*')).length;
    const before = await key();
    for (let i = 0; i < 6; i++) await login(viaCloudflare('203.0.113.4', `198.51.100.${i}`), email);
    expect(await key()).toBe(before + 1);
    expect(await login(viaCloudflare('203.0.113.4', '198.51.100.77'), email)).toBe(423);
    expect(await login(viaCloudflare('203.0.113.5'), email)).toBe(401);
  });

  it('a click is stored under the real visitor, so unique visitors cannot be inflated', async () => {
    const { accessToken } = await signUp(t, 'owner@example.test');
    const made = await t.http
      .post('/api/v1/links')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ originalUrl: 'https://example.com/landing', alias: 'tunnel-ip' });
    expect(made.status).toBe(201);
    const visit = async (headers: Record<string, string>) => {
      const res = await t.http.get('/api/v1/r/tunnel-ip').set({
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36',
        ...headers,
      });
      expect(res.status).toBe(302);
    };
    for (let i = 0; i < 3; i++) await visit(viaCloudflare('203.0.113.6', `198.51.100.${i}`));
    await visit(viaCloudflare('2001:db8:9::1', '203.0.113.6'));

    const clicks = t.app.get<Connection>(getConnectionToken()).collection('clicks');
    let stored: string[] = [];
    for (let i = 0; i < 100 && stored.length < 4; i++) {
      await new Promise((r) => setTimeout(r, 100));
      stored = (await clicks.find().toArray()).map((c) => String(c.ipHash));
    }
    expect(stored).toHaveLength(4);
    expect(new Set(stored).size).toBe(2);
  });
});
