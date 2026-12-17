/** Redirect `GET /r/:code` (test-plan §2.12, ARCHITECTURE §3, §9.3, §9.4). */
import { Types } from 'mongoose';

const { ObjectId } = Types;
import {
  FEATURES,
  api,
  ApiContext,
  bearer,
  createUser,
  describeApi,
  eventually,
  expectError,
  expectNoLeak,
  mustCreateLink,
  redirect,
  REDIRECT_BASE,
  startApi,
  TestUser,
} from './harness';

let ctx: ApiContext;
let alice: TestUser;

describeApi(
  'Redirect',
  () => {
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

    const setRaw = async (code: string, set: Record<string, unknown>) => {
      await ctx.db.collection('links').updateOne({ code }, { $set: set });
      await ctx.flushRedis(); // drop the redirect cache, admin/job code would do the same
    };

    it('API-R-01: 302 to the exact original URL, not cacheable forever', async () => {
      const url = 'https://example.com/ไทย/path?q=a%20b&x=1#frag';
      const l = await mustCreateLink(ctx, alice, { originalUrl: url });
      const res = await redirect(ctx, l.code);
      expect(res.status).toBe(302);
      expect([url, encodeURI(url), new URL(url).href]).toContain(res.headers.location);
      expect(String(res.headers['cache-control'] ?? '')).not.toMatch(/immutable|max-age=(\d{5,})/);
    });

    it('API-R-02: unknown and soft-deleted codes give the same 404 page', async () => {
      const l = await mustCreateLink(ctx, alice);
      await ctx.http.delete(api(`/links/${l.id}`)).set(bearer(alice.accessToken));
      const deleted = await redirect(ctx, l.code);
      const unknown = await redirect(ctx, 'zzzzzzz');
      expect(deleted.status).toBe(404);
      expect(unknown.status).toBe(404);
      expect(deleted.headers.location).toBeUndefined();
      expectNoLeak(deleted);
      expect(deleted.text.replace(l.code, '')).toBe(unknown.text.replace('zzzzzzz', ''));
    });

    it('API-R-03: isActive=false -> 410 disabled page, no Location', async () => {
      const l = await mustCreateLink(ctx, alice);
      await setRaw(l.code, { isActive: false });
      const res = await redirect(ctx, l.code);
      expect(res.status).toBe(410);
      expect(res.headers.location).toBeUndefined();
    });

    it('API-R-04: flagged -> 200 warning page, no Location, no auto-forward', async () => {
      ctx.safeBrowsing.down = true;
      const l = await mustCreateLink(ctx, alice, { originalUrl: 'https://suspicious.example/x' });
      expect(l.status).toBe('flagged');
      const res = await redirect(ctx, l.code);
      expect(res.status).toBe(200);
      expect(res.headers.location).toBeUndefined();
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.text).toContain('suspicious.example');
      expect(res.text).not.toMatch(/http-equiv=["']?refresh/i);
      expect(res.text).not.toMatch(/location\.(href|replace|assign)/i);
    });

    it('API-R-05: blocked -> 410 suspended page (not 451), destination not clickable', async () => {
      const l = await mustCreateLink(ctx, alice, { originalUrl: 'https://later-bad.example/x' });
      await setRaw(l.code, { status: 'blocked' });
      const res = await redirect(ctx, l.code);
      expect(res.status).toBe(410);
      expect(res.headers.location).toBeUndefined();
      expect(res.text).not.toMatch(/href=["']https:\/\/later-bad\.example/i);
    });

    it('API-R-06: codes are case-insensitive, cache hit and miss', async () => {
      const l = await mustCreateLink(ctx, alice, { alias: 'case-test' });
      expect((await redirect(ctx, 'CASE-TEST')).status).toBe(302); // miss
      expect((await redirect(ctx, 'Case-Test')).status).toBe(302); // hit
      expect((await redirect(ctx, l.code)).status).toBe(302);
    });

    it('API-R-07: second hit is served from Redis (Mongo change is not seen until invalidation)', async () => {
      const l = await mustCreateLink(ctx, alice, { originalUrl: 'https://cached.example/' });
      expect((await redirect(ctx, l.code)).headers.location).toBe('https://cached.example/');
      // change Mongo behind the API's back: a cached redirect still answers the old target
      await ctx.db
        .collection('links')
        .updateOne({ code: l.code }, { $set: { originalUrl: 'https://behind-the-back.example/' } });
      expect((await redirect(ctx, l.code)).headers.location).toBe('https://cached.example/');
    });

    it('API-R-08: a click is recorded asynchronously (hashed IP, clickCount +1)', async () => {
      const l = await mustCreateLink(ctx, alice);
      const res = await redirect(ctx, l.code)
        .set('User-Agent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')
        .set('Referer', 'https://line.me/R/');
      expect(res.status).toBe(302);
      const click = await eventually(() =>
        ctx.db.collection('clicks').findOne({ 'meta.linkId': new ObjectId(l.id) }),
      );
      expect(String(click.meta.userId)).toBe(alice.id);
      expect(JSON.stringify(click)).not.toMatch(/127\.0\.0\.1|::ffff|::1/);
      expect(typeof click.ipHash).toBe('string');
      await eventually(async () => {
        const raw = await ctx.db.collection('links').findOne({ code: l.code });
        return raw?.clickCount === 1;
      });
    });

    it('API-R-10 / SEC-RL-02: 301st redirect in a minute from one IP -> 429', async () => {
      const l = await mustCreateLink(ctx, alice);
      for (let i = 0; i < 300; i++) {
        const r = await redirect(ctx, l.code);
        if (r.status !== 302) throw new Error(`request ${i + 1} got ${r.status}`);
      }
      const res = await redirect(ctx, l.code);
      expect(res.status).toBe(429);
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    }, 60_000);

    it('SEC-SSRF-10: no header injection through the stored URL', async () => {
      const res = await ctx.http
        .post(api('/links'))
        .set(bearer(alice.accessToken))
        .send({ originalUrl: 'https://example.com/%0d%0aSet-Cookie:%20x=1' });
      if (res.status === 201) {
        const r = await redirect(ctx, res.body.link.code);
        expect(r.headers['set-cookie'] ?? []).not.toEqual(
          expect.arrayContaining([expect.stringMatching(/^x=1/)]),
        );
        expect(r.headers.location).not.toMatch(/[\r\n]/);
      } else {
        expectError(res, 400, 'URL_INVALID');
      }
    });

    it('code longer than 32 chars or with odd characters -> 404, never 500', async () => {
      for (const code of ['a'.repeat(33), '..%2F..%2Fetc', '%00', '{"$ne":null}']) {
        const res = await ctx.http.get(`${REDIRECT_BASE}/${code}`).redirects(0);
        expect([400, 404]).toContain(res.status);
        expectNoLeak(res);
      }
    });
  },
  FEATURES.redirect,
);

describeApi(
  'GET /health',
  () => {
    beforeAll(async () => {
      ctx = await startApi();
    });
    afterAll(async () => {
      await ctx?.close();
    });

    it('API-H-01: ok when Mongo and Redis are up, nothing sensitive', async () => {
      const res = await ctx.http.get(api('/health'));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'ok', mongo: 'up', redis: 'up' });
      expect(res.text).not.toMatch(/mongodb:\/\/|redis:\/\/|version/i);
    });
  },
  FEATURES.health,
);
