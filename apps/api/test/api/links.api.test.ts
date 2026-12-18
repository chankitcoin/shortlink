/** Links API (test-plan §2.7–2.9, ARCHITECTURE §5, §6, §9.3–9.6, §10). */
import { FORBIDDEN_ALIASES, RANDOM_CODE_REGEX, RESERVED_ALIASES } from '@shortlink/shared';
import * as codeGenerator from '../../src/links/code-generator';
import {
  FEATURES,
  api,
  ApiContext,
  APP_URL,
  bearer,
  createLink,
  createUser,
  describeApi,
  expectError,
  mustCreateLink,
  redirect,
  startApi,
  TestUser,
} from './harness';

let ctx: ApiContext;
let alice: TestUser;

describeApi('Links API', () => {
  beforeAll(async () => {
    ctx = await startApi();
  });
  afterAll(async () => {
    await ctx?.close();
  });
  beforeEach(async () => {
    await ctx.reset();
    alice = await createUser(ctx);
  });

  const get = (path: string, u = alice) => ctx.http.get(api(path)).set(bearer(u.accessToken));
  const patch = (id: string, body: object, u = alice) =>
    ctx.http
      .patch(api(`/links/${id}`))
      .set(bearer(u.accessToken))
      .send(body);
  const del = (id: string, u = alice) =>
    ctx.http.delete(api(`/links/${id}`)).set(bearer(u.accessToken));

  describe('POST /links', () => {
    it('API-LNK-01: 201 with the full link shape and a lower-case base36 code', async () => {
      const res = await createLink(ctx, alice, {
        originalUrl: 'https://example.com/a?b=1#c',
        title: 'Hello',
      });
      expect(res.status).toBe(201);
      const link = res.body.link;
      for (const k of [
        'id',
        'code',
        'shortUrl',
        'originalUrl',
        'title',
        'isActive',
        'status',
        'clickCount',
        'createdAt',
        'updatedAt',
      ]) {
        expect(link).toHaveProperty(k);
      }
      expect(link.code).toMatch(RANDOM_CODE_REGEX);
      expect(link.shortUrl).toBe(`${APP_URL}/${link.code}`);
      expect(link).toMatchObject({
        originalUrl: 'https://example.com/a?b=1#c',
        title: 'Hello',
        isActive: true,
        status: 'ok',
        clickCount: 0,
      });
      expect(link).not.toHaveProperty('userId');
      expect(link).not.toHaveProperty('deletedAt');
    });

    it.each([
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'ftp://example.com/x',
      'mailto:a@example.com',
      'example.com/no-scheme',
      'http://',
      'https:// spaced.example',
    ])('API-LNK-03: %p -> 400 URL_INVALID', async (originalUrl) => {
      expectError(await createLink(ctx, alice, { originalUrl }), 400, 'URL_INVALID');
    });

    it('API-LNK-04: 2048 chars ok, 2049 -> 400', async () => {
      const base = 'https://example.com/';
      const ok = base + 'a'.repeat(2048 - base.length);
      const tooLong = ok + 'a';
      expect((await createLink(ctx, alice, { originalUrl: ok })).status).toBe(201);
      const res = await createLink(ctx, alice, { originalUrl: tooLong });
      expect(res.status).toBe(400);
      expect(['URL_INVALID', 'VALIDATION_ERROR']).toContain(res.body.error.code);
    });

    it('API-LNK-05: alias is lower-cased', async () => {
      const a = await mustCreateLink(ctx, alice, { alias: 'my-link_1' });
      expect(a.code).toBe('my-link_1');
      const b = await mustCreateLink(ctx, alice, { alias: 'MyPromo' });
      expect(b.code).toBe('mypromo');
    });

    it('API-LNK-06: duplicate alias (any case, any owner, existing random code) -> 409 ALIAS_TAKEN', async () => {
      const bob = await createUser(ctx);
      await mustCreateLink(ctx, bob, { alias: 'promo' });
      expectError(
        await createLink(ctx, alice, { originalUrl: 'https://x.example', alias: 'PROMO' }),
        409,
        'ALIAS_TAKEN',
      );
      const random = await mustCreateLink(ctx, alice);
      expectError(
        await createLink(ctx, alice, {
          originalUrl: 'https://x.example',
          alias: random.code.toUpperCase(),
        }),
        409,
        'ALIAS_TAKEN',
      );
    });

    it('API-LNK-07/09: every reserved and forbidden alias, any case -> 400 ALIAS_RESERVED', async () => {
      const words = [...RESERVED_ALIASES, ...FORBIDDEN_ALIASES].filter((w) =>
        /^[a-z0-9][a-z0-9_-]{1,30}[a-z0-9]$/.test(w),
      );
      for (const w of words) {
        for (const alias of [w, w.toUpperCase()]) {
          await ctx.flushRedis(); // stay under 30 creations/hour
          const res = await createLink(ctx, alice, { originalUrl: 'https://x.example', alias });
          expectError(res, 400, 'ALIAS_RESERVED');
        }
      }
    });

    it('API-LNK-07: reserved words that fail the format (r, me, _next) are still refused', async () => {
      for (const alias of ['r', 'me', '_next']) {
        const res = await createLink(ctx, alice, { originalUrl: 'https://x.example', alias });
        expect(res.status).toBe(400);
        expect(['VALIDATION_ERROR', 'ALIAS_RESERVED']).toContain(res.body.error.code);
      }
    });

    it.each([
      ['ab', 400],
      ['abc', 201],
      ['a'.repeat(32), 201],
      ['a'.repeat(33), 400],
      ['-abc', 400],
      ['abc-', 400],
      ['_abc', 400],
      ['abc_', 400],
      ['a-b_c', 201],
      ['a/b', 400],
      ['a.b', 400],
      ['a%2Fb', 400],
      ['a b', 400],
      ['ab😀', 400],
      ['ลิงก์ไทย', 400],
      ['İstanbul', 400],
    ])('API-LNK-08: alias %p -> %i', async (alias, status) => {
      const res = await createLink(ctx, alice, { originalUrl: 'https://x.example', alias });
      if (status === 201) expect(res.status).toBe(201);
      else expectError(res, 400, 'VALIDATION_ERROR');
    });

    it('API-LNK-10: blocklisted domain and its subdomains -> 400 URL_UNSAFE', async () => {
      // bad.test is in the app's URL_BLOCKLIST (harness BLOCKLIST)
      for (const originalUrl of [
        'https://bad.test/x',
        'https://x.bad.test/',
        'https://BAD.test./y',
      ]) {
        expectError(await createLink(ctx, alice, { originalUrl }), 400, 'URL_UNSAFE');
      }
    });

    it('API-LNK-11: Safe Browsing says unsafe -> 400 URL_UNSAFE', async () => {
      expectError(
        await createLink(ctx, alice, { originalUrl: 'https://malware.test/payload' }),
        400,
        'URL_UNSAFE',
      );
    });

    it('API-LNK-12: Safe Browsing unreachable -> 201 with status=flagged', async () => {
      ctx.safeBrowsing.down = true;
      const link = await mustCreateLink(ctx, alice, { originalUrl: 'https://unknown.example' });
      expect(link.status).toBe('flagged');
    });

    it.each(['userId', 'clickCount', 'status', 'code', 'deletedAt', 'isActive2'])(
      'API-LNK-13: client may not send %p -> 400 VALIDATION_ERROR',
      async (field) => {
        const res = await createLink(ctx, alice, {
          originalUrl: 'https://x.example',
          [field]: field === 'clickCount' ? 999 : 'x',
        });
        expectError(res, 400, 'VALIDATION_ERROR');
      },
    );

    it('API-LNK-14 / SEC-RL-01: 31st link in an hour -> 429 RATE_LIMITED with Retry-After', async () => {
      for (let i = 0; i < 30; i++) {
        const res = await createLink(ctx, alice, { originalUrl: `https://example.com/${i}` });
        expect(res.status).toBe(201);
      }
      const res = await createLink(ctx, alice, { originalUrl: 'https://example.com/31' });
      expectError(res, 429, 'RATE_LIMITED');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('API-LNK-15: 25 parallel creations get distinct codes', async () => {
      const results = await Promise.all(
        Array.from({ length: 25 }, (_, i) =>
          createLink(ctx, alice, { originalUrl: `https://example.com/p${i}` }),
        ),
      );
      expect(results.every((r) => r.status === 201)).toBe(true);
      expect(new Set(results.map((r) => r.body.link.code)).size).toBe(25);
    });

    describe('API-LNK-15b: random code collisions', () => {
      let codes: jest.SpiedFunction<typeof codeGenerator.randomCode>;
      beforeEach(() => {
        codes = jest.spyOn(codeGenerator, 'randomCode');
      });
      afterEach(() => codes.mockRestore());

      it('4 collisions, then a free code -> 201 with the fifth', async () => {
        await mustCreateLink(ctx, alice, { alias: 'taken01' });
        for (let i = 0; i < 4; i += 1) codes.mockReturnValueOnce('taken01');
        codes.mockReturnValueOnce('free001');
        const res = await createLink(ctx, alice, { originalUrl: 'https://example.com/15b' });
        expect(res.status).toBe(201);
        expect(res.body.link.code).toBe('free001');
        expect(codes).toHaveBeenCalledTimes(5);
      });

      it('only collisions -> 503 SERVICE_UNAVAILABLE, no link stored', async () => {
        await mustCreateLink(ctx, alice, { alias: 'taken01' });
        codes.mockReturnValue('taken01');
        expectError(
          await createLink(ctx, alice, { originalUrl: 'https://example.com/15b' }),
          503,
          'SERVICE_UNAVAILABLE',
        );
        expect(await ctx.db.collection('links').countDocuments({})).toBe(1);
      });
    });

    it.each([
      'https://short.macdev.online/abc',
      'https://SHORT.MACDEV.ONLINE/abc',
      'https://short.macdev.online:443/abc',
      'https://short.macdev.online./abc',
      'http://short.macdev.online/abc',
    ])('API-LNK-16: self reference %p -> 400 URL_SELF_REFERENCE', async (originalUrl) => {
      expectError(await createLink(ctx, alice, { originalUrl }), 400, 'URL_SELF_REFERENCE');
    });

    it('API-ID-08b / §10.3: a soft-deleted code can never be taken again', async () => {
      const l = await mustCreateLink(ctx, alice, { alias: 'gone-soon' });
      expect((await del(l.id)).status).toBe(204);
      const bob = await createUser(ctx);
      expectError(
        await createLink(ctx, bob, { originalUrl: 'https://x.example', alias: 'gone-soon' }),
        409,
        'ALIAS_TAKEN',
      );
      expectError(
        await createLink(ctx, alice, { originalUrl: 'https://x.example', alias: 'GONE-SOON' }),
        409,
        'ALIAS_TAKEN',
      );
    });
  });

  describe('GET /links', () => {
    it('API-LST-01: own links only, newest first, soft-deleted hidden', async () => {
      const bob = await createUser(ctx);
      await mustCreateLink(ctx, bob, { title: 'bob link' });
      const a1 = await mustCreateLink(ctx, alice, { title: 'first' });
      const a2 = await mustCreateLink(ctx, alice, { title: 'second' });
      const a3 = await mustCreateLink(ctx, alice, { title: 'third' });
      await del(a3.id);
      const res = await get('/links');
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(2);
      expect(res.body.page).toBe(1);
      expect(res.body.items.map((l: { id: string }) => l.id)).toEqual([a2.id, a1.id]);
    });

    it.each([
      ['101', 400],
      ['0', 400],
      ['-1', 400],
      ['abc', 400],
      ['1.5', 400],
      ['100', 200],
    ])('API-LST-02: limit=%s -> %i', async (limit, status) => {
      const res = await get(`/links?limit=${limit}`);
      if (status === 200) expect(res.status).toBe(200);
      else expectError(res, 400, 'VALIDATION_ERROR');
    });

    it('API-LST-03: page past the end -> empty items, correct total', async () => {
      await mustCreateLink(ctx, alice);
      const res = await get('/links?page=5&limit=20');
      expect(res.status).toBe(200);
      expect(res.body.items).toEqual([]);
      expect(res.body.total).toBe(1);
    });

    it('API-LST-04: q searches own title/url only', async () => {
      const bob = await createUser(ctx);
      await mustCreateLink(ctx, bob, { title: 'Winter promo' });
      const mine = await mustCreateLink(ctx, alice, { title: 'Winter promo' });
      await mustCreateLink(ctx, alice, { title: 'Other' });
      const res = await get('/links?q=winter');
      expect(res.status).toBe(200);
      expect(res.body.items.map((l: { id: string }) => l.id)).toEqual([mine.id]);
    });

    it.each([
      ['the alias', 'spring-sale'],
      ['part of the title', 'Wint'],
      ['part of a Thai title', 'ลดราคา'],
      ['part of the URL', 'catal'],
    ])('API-LST-04b: q finds a link by %s, and nothing else', async (_what, q) => {
      const mine = await mustCreateLink(ctx, alice, {
        alias: 'spring-sale',
        title: 'Winter โปรลดราคาพิเศษ',
        originalUrl: 'https://shop.example/catalog',
      });
      await mustCreateLink(ctx, alice, { title: 'Other', originalUrl: 'https://sale.example/' });
      const res = await get(`/links?q=${encodeURIComponent(q)}`);
      expect(res.status).toBe(200);
      expect(res.body.items.map((l: { id: string }) => l.id)).toEqual([mine.id]);
    });

    it('API-LST-04c: every word must match, in any of the three fields', async () => {
      const mine = await mustCreateLink(ctx, alice, {
        alias: 'spring-sale',
        title: 'Winter promo',
        originalUrl: 'https://shop.example/catalog',
      });
      await mustCreateLink(ctx, alice, { title: 'Winter only' });
      const ids = async (q: string) => {
        const res = await get(`/links?q=${encodeURIComponent(q)}`);
        expect(res.status).toBe(200);
        expect(res.body.total).toBe(res.body.items.length);
        return res.body.items.map((l: { id: string }) => l.id);
      };
      expect(await ids('  SPRING  winter\tcatalog ')).toEqual([mine.id]);
      expect(await ids('winter nothing')).toEqual([]);
      expect(await ids('winter')).toHaveLength(2);
      expect(await ids('   ')).toHaveLength(2);
    });

    it.each(['.*', '$', '^', 'a|b', '[a-z]', '(x)', '{1}', '\\d', 'c++', 'a/b?c=#1', '\0'])(
      'API-LST-04d: q=%j is taken literally',
      async (q) => {
        await mustCreateLink(ctx, alice, { title: 'abc xyz 123' });
        const hit = q === '\0' ? null : await mustCreateLink(ctx, alice, { title: `t ${q} t` });
        const res = await get(`/links?q=${encodeURIComponent(q)}`);
        expect(res.status).toBe(200);
        expect(res.body.items.map((l: { id: string }) => l.id)).toEqual(hit ? [hit.id] : []);
      },
    );

    it('API-LST-04e: q over 200 characters or 20 words -> 400', async () => {
      const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join('+');
      expect((await get(`/links?q=${'a'.repeat(200)}`)).status).toBe(200);
      expect((await get(`/links?q=${words(20)}`)).status).toBe(200);
      expectError(await get(`/links?q=${'a'.repeat(201)}`), 400, 'VALIDATION_ERROR');
      expectError(await get(`/links?q=${words(21)}`), 400, 'VALIDATION_ERROR');
    });

    it("API-LST-04f: q never finds another user's or a deleted link", async () => {
      const bob = await createUser(ctx);
      await mustCreateLink(ctx, bob, { alias: 'secret-bob', title: 'secret' });
      const gone = await mustCreateLink(ctx, alice, { alias: 'secret-gone', title: 'secret' });
      await ctx.http
        .delete(api(`/links/${gone.id}`))
        .set(bearer(alice.accessToken))
        .expect(204);
      for (const q of ['secret', 'secret-bob', 'example', bob.id]) {
        const res = await get(`/links?q=${encodeURIComponent(q)}`);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ items: [], total: 0 });
      }
    });

    it('API-LST-05: status filter and invalid status', async () => {
      ctx.safeBrowsing.down = true;
      const flagged = await mustCreateLink(ctx, alice, { originalUrl: 'https://f.example' });
      ctx.safeBrowsing.down = false;
      await mustCreateLink(ctx, alice);
      const res = await get('/links?status=flagged');
      expect(res.body.items.map((l: { id: string }) => l.id)).toEqual([flagged.id]);
      expectError(await get('/links?status=evil'), 400, 'VALIDATION_ERROR');
    });

    it.each(['-createdAt', 'createdAt', '-clickCount', 'clickCount'])(
      'API-LST-06: sort=%s is accepted',
      async (sort) => {
        expect((await get(`/links?sort=${sort}`)).status).toBe(200);
      },
    );

    it.each(['userId', 'passwordHash', '-title', '$where'])(
      'API-LST-06: sort=%s -> 400',
      async (sort) => {
        expectError(await get(`/links?sort=${encodeURIComponent(sort)}`), 400, 'VALIDATION_ERROR');
      },
    );
  });

  describe('GET/PATCH/DELETE /links/:id', () => {
    it('API-ID-01/03: get own link; unknown id -> 404 NOT_FOUND', async () => {
      const l = await mustCreateLink(ctx, alice);
      expect((await get(`/links/${l.id}`)).body.link.id).toBe(l.id);
      expectError(await get(`/links/${'a'.repeat(24)}`), 404, 'NOT_FOUND');
    });

    it.each(['abc', '%7B%22%24ne%22%3Anull%7D', 'a'.repeat(25)])(
      'API-ID-02: malformed id %p -> 404 NOT_FOUND, never 500',
      async (id) => {
        expectError(await get(`/links/${id}`), 404, 'NOT_FOUND');
      },
    );

    it('API-ID-04: PATCH originalUrl re-validates and invalidates the redirect cache', async () => {
      const l = await mustCreateLink(ctx, alice, { originalUrl: 'https://old.example/' });
      if (FEATURES.redirect)
        expect((await redirect(ctx, l.code)).headers.location).toBe('https://old.example/');
      const res = await patch(l.id, { originalUrl: 'https://new.example/' });
      expect(res.status).toBe(200);
      expect(res.body.link.originalUrl).toBe('https://new.example/');
      if (FEATURES.redirect)
        expect((await redirect(ctx, l.code)).headers.location).toBe('https://new.example/');
      expectError(
        await patch(l.id, { originalUrl: 'http://127.0.0.1/' }),
        400,
        'URL_PRIVATE_NETWORK',
      );
      expectError(await patch(l.id, { originalUrl: 'javascript:alert(1)' }), 400, 'URL_INVALID');
      expectError(await patch(l.id, { originalUrl: 'https://malware.test/' }), 400, 'URL_UNSAFE');
    });

    it('API-ID-05: isActive=false -> redirect 410 immediately, true -> 302 again', async () => {
      const l = await mustCreateLink(ctx, alice);
      if (FEATURES.redirect) expect((await redirect(ctx, l.code)).status).toBe(302); // warm the cache
      expect((await patch(l.id, { isActive: false })).status).toBe(200);
      if (FEATURES.redirect) expect((await redirect(ctx, l.code)).status).toBe(410);
      expect((await patch(l.id, { isActive: true })).status).toBe(200);
      if (FEATURES.redirect) expect((await redirect(ctx, l.code)).status).toBe(302);
    });

    it.each(['code', 'userId', 'clickCount', 'status', 'deletedAt'])(
      'API-ID-06: PATCH %p -> 400 VALIDATION_ERROR',
      async (field) => {
        const l = await mustCreateLink(ctx, alice);
        expectError(
          await patch(l.id, { [field]: field === 'clickCount' ? 1 : 'x' }),
          400,
          'VALIDATION_ERROR',
        );
      },
    );

    it('API-ID-07: empty PATCH body -> 400', async () => {
      const l = await mustCreateLink(ctx, alice);
      expectError(await patch(l.id, {}), 400, 'VALIDATION_ERROR');
    });

    it('API-ID-08/09: DELETE is a soft delete; then 404 everywhere', async () => {
      const l = await mustCreateLink(ctx, alice);
      if (FEATURES.redirect) expect((await redirect(ctx, l.code)).status).toBe(302); // warm the cache
      expect((await del(l.id)).status).toBe(204);
      const raw = await ctx.db.collection('links').findOne({ code: l.code });
      expect(raw?.deletedAt).toBeInstanceOf(Date);
      expectError(await get(`/links/${l.id}`), 404, 'NOT_FOUND');
      expectError(await patch(l.id, { title: 'x' }), 404, 'NOT_FOUND');
      expectError(await del(l.id), 404, 'NOT_FOUND');
      if (FEATURES.redirect) expect((await redirect(ctx, l.code)).status).toBe(404);
    });
  });
});
