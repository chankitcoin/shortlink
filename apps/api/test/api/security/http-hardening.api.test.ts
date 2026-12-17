/**
 * Phase 3 security audit (ARCHITECTURE §6): Helmet/CSP, CORS, CSRF, cache rules, body parsing,
 * redirect rate limit and NoSQL edge cases over the real HTTP stack.
 */
import {
  api,
  ApiContext,
  APP_URL,
  bearer,
  createUser,
  describeApi,
  expectError,
  mustCreateLink,
  redirect,
  startApi,
  TestUser,
} from '../harness';

const EVIL = 'https://evil.test';
const REDIRECT_LIMIT = 5;

let ctx: ApiContext;
let alice: TestUser;
let savedLimit: string | undefined;

function expectApiHeaders(res: { headers: Record<string, string> }): void {
  const h = res.headers;
  expect(h['content-security-policy']).toContain("default-src 'none'");
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['referrer-policy']).toBe('no-referrer');
  expect(h['cross-origin-opener-policy']).toBe('same-origin');
  expect(h['cross-origin-resource-policy']).toBe('same-site');
  expect(h['x-powered-by']).toBeUndefined();
  expect(h['access-control-allow-origin']).not.toBe('*');
}

describeApi('HTTP hardening', () => {
  beforeAll(async () => {
    savedLimit = process.env.REDIRECT_RATE_LIMIT;
    process.env.REDIRECT_RATE_LIMIT = String(REDIRECT_LIMIT);
    ctx = await startApi();
  });
  afterAll(async () => {
    await ctx?.close();
    if (savedLimit === undefined) delete process.env.REDIRECT_RATE_LIMIT;
    else process.env.REDIRECT_RATE_LIMIT = savedLimit;
  });
  beforeEach(async () => {
    await ctx.reset();
    alice = await createUser(ctx);
  });

  describe('SEC-HDR: Helmet headers on every kind of response', () => {
    it('200, 401, 404, 400 and 413 all carry the headers', async () => {
      const big = { email: 'a@example.test', password: 'x'.repeat(20_000) };
      const responses = [
        await ctx.http.get(api('/me')).set(bearer(alice.accessToken)),
        await ctx.http.get(api('/me')),
        await ctx.http.get(api('/no-such-route')),
        await ctx.http.post(api('/auth/login')).send({ email: 1 }),
        await ctx.http.post(api('/auth/login')).send(big),
      ];
      expect(responses.map((r) => r.status)).toEqual([200, 401, 404, 400, 413]);
      for (const res of responses) expectApiHeaders(res);
    });

    it('no HSTS outside production (HSTS on localhost breaks dev)', async () => {
      const res = await ctx.http.get(api('/me'));
      expect(res.headers['strict-transport-security']).toBeUndefined();
    });

    it('JSON with tokens or user data is never cached', async () => {
      const login = await ctx.http
        .post(api('/auth/login'))
        .send({ email: alice.email, password: 'correct-horse-9' });
      expect(login.status).toBe(200);
      expect(login.headers['cache-control']).toBe('no-store');
      const link = await mustCreateLink(ctx, alice);
      for (const path of ['/me', '/links', `/links/${link.id}`]) {
        const res = await ctx.http.get(api(path)).set(bearer(alice.accessToken));
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
      }
      // errors too
      expect((await ctx.http.get(api('/me'))).headers['cache-control']).toBe('no-store');
    });

    it('QR keeps its own private cache rule', async () => {
      const link = await mustCreateLink(ctx, alice);
      const res = await ctx.http.get(api(`/links/${link.id}/qr`)).set(bearer(alice.accessToken));
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('private, max-age=300');
    });

    it('redirect 302 and HTML pages carry nosniff and a CSP', async () => {
      const link = await mustCreateLink(ctx, alice);
      const ok = await redirect(ctx, link.code);
      expect(ok.status).toBe(302);
      expect(ok.headers['x-content-type-options']).toBe('nosniff');
      expect(ok.headers['content-security-policy']).toContain("default-src 'none'");
      const missing = await redirect(ctx, 'zzzzzzzz').set('Accept', 'text/html');
      expect(missing.status).toBe(404);
      expect(missing.headers['content-security-policy']).toContain("default-src 'none'");
      expect(missing.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(missing.headers['x-frame-options']).toBe('DENY');
    });
  });

  describe('SEC-CORS: only the web origin', () => {
    it('preflight from the web origin is allowed with credentials and the needed methods', async () => {
      const res = await ctx.http
        .options(api('/links/abc'))
        .set('Origin', APP_URL)
        .set('Access-Control-Request-Method', 'PATCH')
        .set('Access-Control-Request-Headers', 'authorization,content-type');
      expect(res.status).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe(APP_URL);
      expect(res.headers['access-control-allow-credentials']).toBe('true');
      expect(res.headers['access-control-allow-methods']).toContain('PATCH');
      expect(res.headers['access-control-allow-headers']?.toLowerCase()).toContain('authorization');
      expect(res.headers.vary).toMatch(/Origin/);
    });

    it.each([
      EVIL,
      'null',
      `${APP_URL}.evil.test`,
      APP_URL.replace('https', 'http'),
      `${APP_URL}:8443`,
    ])('origin %s gets no CORS grant (preflight or real request)', async (origin) => {
      const pre = await ctx.http
        .options(api('/links'))
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization,content-type');
      expect(pre.headers['access-control-allow-origin']).toBeUndefined();
      const get = await ctx.http
        .get(api('/me'))
        .set('Origin', origin)
        .set(bearer(alice.accessToken));
      expect(get.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('SEC-CSRF: no state change from another site', () => {
    type Method = 'post' | 'patch' | 'delete';
    const call = (m: Method, path: string) => ctx.http[m](api(path));
    const unsafe = (): Array<[Method, string, Record<string, unknown>]> => [
      ['post', '/auth/register', { email: 'x@example.test', password: 'correct-horse-9' }],
      ['post', '/auth/login', { email: alice.email, password: 'correct-horse-9' }],
      ['post', '/auth/refresh', {}],
      ['post', '/auth/logout', {}],
      ['post', '/auth/forgot-password', { email: alice.email }],
      ['post', '/auth/reset-password', { token: 'x', newPassword: 'brand-new-pass-1' }],
      ['post', '/auth/verify-email', { token: 'x' }],
      ['post', '/auth/resend-verification', { email: alice.email }],
      ['post', '/links', { originalUrl: 'https://example.com/' }],
      ['patch', '/links/000000000000000000000000', { title: 'x' }],
      ['delete', '/links/000000000000000000000000', {}],
      ['post', '/me/delete', { password: 'correct-horse-9' }],
    ];

    it('every unsafe endpoint refuses Sec-Fetch-Site: cross-site with 403 FORBIDDEN', async () => {
      for (const [method, path, body] of unsafe()) {
        const res = await call(method, path)
          .set(bearer(alice.accessToken))
          .set('Sec-Fetch-Site', 'cross-site')
          .send(body);
        if (res.status !== 403) throw new Error(`${method} ${path} -> ${res.status} ${res.text}`);
        expectError(res, 403, 'FORBIDDEN');
      }
    });

    it.each([EVIL, 'null', `${APP_URL}.evil.test`])(
      'every unsafe endpoint refuses Origin %s',
      async (origin) => {
        for (const [method, path, body] of unsafe()) {
          const res = await call(method, path)
            .set(bearer(alice.accessToken))
            .set('Origin', origin)
            .send(body);
          if (res.status !== 403) throw new Error(`${method} ${path} -> ${res.status} ${res.text}`);
        }
      },
    );

    it('same-origin browser requests and non-browser clients still work', async () => {
      const same = await ctx.http
        .post(api('/links'))
        .set(bearer(alice.accessToken))
        .set('Origin', APP_URL)
        .set('Sec-Fetch-Site', 'same-origin')
        .send({ originalUrl: 'https://example.com/a' });
      expect(same.status).toBe(201);
      const curl = await ctx.http
        .post(api('/links'))
        .set(bearer(alice.accessToken))
        .send({ originalUrl: 'https://example.com/b' });
      expect(curl.status).toBe(201);
    });

    it('a sibling subdomain (Sec-Fetch-Site: same-site) without an allowed Origin is refused', async () => {
      const res = await ctx.http.post(api('/auth/logout')).set('Sec-Fetch-Site', 'same-site');
      expectError(res, 403, 'FORBIDDEN');
    });

    it('safe methods are not blocked (links shared from other sites must open)', async () => {
      const link = await mustCreateLink(ctx, alice);
      const res = await redirect(ctx, link.code).set('Sec-Fetch-Site', 'cross-site');
      expect(res.status).toBe(302);
    });

    it.each([
      ['text/plain', JSON.stringify({ email: 'a@example.test', password: 'correct-horse-9' })],
      ['application/x-www-form-urlencoded', 'email=a%40example.test&password=correct-horse-9'],
      [
        'multipart/form-data; boundary=x',
        '--x\r\nContent-Disposition: form-data; name="email"\r\n\r\na@example.test\r\n--x--',
      ],
    ])(
      'a "simple" %s body (HTML form / no-preflight fetch) is never parsed',
      async (type, body) => {
        const res = await ctx.http.post(api('/auth/login')).set('Content-Type', type).send(body);
        expect([400, 415]).toContain(res.status);
        expect(res.body.accessToken).toBeUndefined();
        expect(res.headers['set-cookie']).toBeUndefined();
      },
    );
  });

  describe('SEC-RL-02: redirect rate limit cannot be dodged', () => {
    it('rotating X-Forwarded-For does not reset the limit (trust proxy off)', async () => {
      const link = await mustCreateLink(ctx, alice);
      for (let i = 0; i < REDIRECT_LIMIT; i++) {
        const r = await redirect(ctx, link.code).set('X-Forwarded-For', `203.0.113.${i}`);
        expect(r.status).toBe(302);
      }
      const res = await redirect(ctx, link.code).set('X-Forwarded-For', '198.51.100.7');
      expect(res.status).toBe(429);
    });

    it('unknown codes count too (no free code enumeration)', async () => {
      for (let i = 0; i < REDIRECT_LIMIT; i++) {
        expect((await redirect(ctx, `nope${i}xyz`)).status).toBe(404);
      }
      expect((await redirect(ctx, 'nopezzzz')).status).toBe(429);
    });

    it('HEAD counts as well, and the 429 carries Retry-After and the JSON error for API clients', async () => {
      const link = await mustCreateLink(ctx, alice);
      for (let i = 0; i < REDIRECT_LIMIT; i++) {
        expect((await ctx.http.head(`/api/v1/r/${link.code}`).redirects(0)).status).toBe(302);
      }
      const res = await redirect(ctx, link.code).set('Accept', 'application/json');
      expectError(res, 429, 'RATE_LIMITED');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    });
  });

  describe('SEC-NOSQL: query and body edge cases', () => {
    it.each([
      '/links?q=a&q=b',
      '/links?page=1&page=2',
      '/links?limit=100000',
      '/links?sort=__proto__',
    ])('GET %s -> 400', async (path) => {
      expectError(
        await ctx.http.get(api(path)).set(bearer(alice.accessToken)),
        400,
        'VALIDATION_ERROR',
      );
    });

    it('PATCH with operators or owner fields -> 400 and nothing changes', async () => {
      const link = await mustCreateLink(ctx, alice);
      for (const body of [
        { $set: { userId: '000000000000000000000000' } },
        { title: { $ne: null } },
        { userId: '000000000000000000000000' },
        { status: 'ok' },
        { clickCount: 999 },
        // raw JSON: own __proto__ / constructor keys (prototype pollution attempts)
        '{"__proto__":{"isAdmin":true},"title":"x"}',
        '{"title":"x","constructor":{"prototype":{"polluted":1}}}',
        '{"title":"x","nested":{"__proto__":{"polluted":1}}}',
      ]) {
        const res = await ctx.http
          .patch(api(`/links/${link.id}`))
          .set(bearer(alice.accessToken))
          .set('Content-Type', 'application/json')
          .send(body);
        expectError(res, 400, 'VALIDATION_ERROR');
      }
      const raw = await ctx.db.collection('links').findOne({ code: link.code });
      expect(String(raw?.userId)).toBe(alice.id);
      expect(raw?.clickCount ?? 0).toBe(0);
      expect(raw?.title).not.toBe('x');
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
    });
  });
});
