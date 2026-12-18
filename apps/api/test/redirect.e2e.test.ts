import { INestApplication } from '@nestjs/common';
import Redis from 'ioredis';
import request from 'supertest';
import { Types } from 'mongoose';
import { LinksRepository } from '../src/database/repositories/links.repository';
import { startTestDb, TestDb } from './helpers';
import { bootRedirectApp, startTestRedis, TEST_IP_SECRET, waitFor } from './redirect-helpers';
import { systemScope } from '../src/database/owner-scope.plugin';
import { IpHasher } from '../src/rate-limit/ip-hasher.service';
import { INVALIDATE_RETRY_MS, LinkCacheService } from '../src/redis/link-cache.service';
import { REDIS } from '../src/redis/redis.tokens';
import { ClickWorker } from '../src/clicks/click.worker';
import { signWarningToken } from '../src/redirect/warning-token';
import { RedirectRateLimiter } from '../src/redirect/redirect-rate-limit';

const CHROME_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

let db: TestDb;
let redisSrv: Awaited<ReturnType<typeof startTestRedis>>;
let redis: Redis;
let app: INestApplication;
const owner = new Types.ObjectId();
let ipSeq = 0;
const nextIp = () => `198.51.100.${++ipSeq % 250}`;

async function link(code: string, extra: Record<string, unknown> = {}) {
  return db.m.Link.create({
    userId: owner,
    code,
    originalUrl: `https://dest.example/${code}?utm=1`,
    ...extra,
  });
}
const get = (path: string, ip = nextIp()) =>
  request(app.getHttpServer()).get(path).set('x-forwarded-for', ip).set('user-agent', CHROME_MAC);
const clickCount = async (code: string) =>
  (await systemScope(db.m.Link.findOne({ code })).lean())?.clickCount ?? -1;

beforeAll(async () => {
  [db, redisSrv] = await Promise.all([startTestDb('shortlink_redirect_test'), startTestRedis()]);
  redis = new Redis(redisSrv.url);
  app = await bootRedirectApp({ mongoUri: db.uri, redisUrl: redisSrv.url });
  await app.get(ClickWorker).waitUntilReady();
});
afterAll(async () => {
  await app?.close();
  redis?.disconnect();
  await Promise.all([db?.stop(), redisSrv?.stop()]);
});
beforeEach(async () => {
  await systemScope(db.m.Link.deleteMany({}));
  await systemScope(db.m.Click.deleteMany({}));
  await redis.flushall();
});

describe('GET /api/v1/r/:code: link states (ARCHITECTURE §9.4)', () => {
  it('ok → 302 with Location, Cache-Control and Referrer-Policy', async () => {
    await link('hello-1');
    const res = await get('/api/v1/r/hello-1').expect(302);
    expect(res.headers.location).toBe('https://dest.example/hello-1?utm=1');
    expect(res.headers['cache-control']).toBe('private, max-age=0');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });

  it('code is case-insensitive', async () => {
    await link('mixed-case');
    await get('/api/v1/r/MiXeD-CaSe').expect(302);
  });

  it('unknown code → 404 page', async () => {
    const res = await get('/api/v1/r/nope123').expect(404);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('ไม่พบลิงก์นี้');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('soft-deleted → 404', async () => {
    await link('deleted-1', { deletedAt: new Date() });
    await get('/api/v1/r/deleted-1').expect(404);
  });

  it('isActive=false → 410 disabled page', async () => {
    await link('off-1', { isActive: false });
    const res = await get('/api/v1/r/off-1').expect(410);
    expect(res.text).toContain('ลิงก์นี้ถูกปิดใช้งาน');
  });

  it('expired (expiresAt in the past) → 410', async () => {
    await link('old-1', { expiresAt: new Date(Date.now() - 1000) });
    await get('/api/v1/r/old-1').expect(410);
  });

  it('status=blocked → 410 blocked page, never redirects', async () => {
    await link('bad-1', { status: 'blocked' });
    const res = await get('/api/v1/r/bad-1').expect(410);
    expect(res.text).toContain('ถูกระงับเพราะไม่ปลอดภัย');
    expect(res.headers.location).toBeUndefined();
  });

  it('status=flagged → 200 warning; destination is plain text; signed continue link → 302', async () => {
    await link('warn-1', { status: 'flagged' });
    const ip = nextIp();
    const res = await get('/api/v1/r/warn-1', ip).expect(200);
    expect(res.text).toContain('ลิงก์นี้อาจไม่ปลอดภัย');
    expect(res.text).toContain('dest.example');
    expect(res.text).not.toContain('href="https://dest.example');
    const go = /href="\?go=([^"]+)"/.exec(res.text)?.[1];
    expect(go).toBeTruthy();
    const cont = await get(`/api/v1/r/warn-1?go=${go}`, ip).expect(302);
    expect(cont.headers.location).toBe('https://dest.example/warn-1?utm=1');
  });

  it('flagged: a continue link shared with someone else shows them the warning', async () => {
    await link('warn-s', { status: 'flagged' });
    const page = await get('/api/v1/r/warn-s', '192.0.2.10').expect(200);
    const go = /href="\?go=([^"]+)"/.exec(page.text)![1];
    const res = await get(`/api/v1/r/warn-s?go=${go}`, '192.0.2.11').expect(200);
    expect(res.text).toContain('ลิงก์นี้อาจไม่ปลอดภัย');
    await get(`/api/v1/r/warn-s?go=${go}`, '192.0.2.10').expect(302);
  });

  it('flagged: forged, expired or other-code tokens show the warning again', async () => {
    await link('warn-2', { status: 'flagged' });
    const ip = '192.0.2.12';
    const visitor = app.get(IpHasher).hashNetwork(ip);
    const other = signWarningToken('warn-3', visitor, TEST_IP_SECRET);
    const expired = signWarningToken('warn-2', visitor, TEST_IP_SECRET, Date.now() - 11 * 60_000);
    for (const go of ['1', 'x.y', other, expired]) {
      await get(`/api/v1/r/warn-2?go=${encodeURIComponent(go)}`, ip).expect(200);
    }
  });

  it('flagged warning page escapes the destination host', async () => {
    await link('warn-x', {
      status: 'flagged',
      originalUrl: 'https://a.example/"><script>alert(1)</script>',
    });
    const res = await get('/api/v1/r/warn-x').expect(200);
    expect(res.text).not.toContain('<script>');
  });

  it('malformed codes → 404 without touching Redis or MongoDB', async () => {
    for (const bad of ['a', '-abc', 'abc_', 'x'.repeat(40), '%24ne', 'a.b.c']) {
      await get(`/api/v1/r/${bad}`).expect(404);
    }
    expect(await redis.keys('link:*')).toEqual([]);
  });

  it('Accept: application/json → error body from errors.ts', async () => {
    await link('off-2', { isActive: false });
    const res = await get('/api/v1/r/off-2').set('accept', 'application/json').expect(410);
    expect(res.body).toEqual({
      error: { code: 'LINK_DISABLED', message: expect.any(String) },
    });
    const nf = await get('/api/v1/r/none-here').set('accept', 'application/json').expect(404);
    expect(nf.body.error.code).toBe('NOT_FOUND');
  });
});

describe('Redis cache (link:{code})', () => {
  it('first request reads MongoDB and caches 1 h; next requests are served from cache', async () => {
    const doc = await link('cache-1');
    await get('/api/v1/r/cache-1').expect(302);
    const key = LinkCacheService.key('cache-1');
    await waitFor(
      () => redis.get(key),
      (v) => v !== null,
    );
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(3500);
    expect(ttl).toBeLessThanOrEqual(3600);
    expect(JSON.parse((await redis.get(key))!)).toMatchObject({
      id: String(doc._id),
      userId: String(owner),
      url: 'https://dest.example/cache-1?utm=1',
      active: true,
      status: 'ok',
    });

    // Change MongoDB behind the cache: the cached answer stays until invalidated.
    await systemScope(
      db.m.Link.updateOne({ code: 'cache-1' }, { $set: { originalUrl: 'https://new.example' } }),
    );
    expect((await get('/api/v1/r/cache-1').expect(302)).headers.location).toContain('dest.example');

    await app.get(LinkCacheService).invalidate(['CACHE-1']);
    expect((await get('/api/v1/r/cache-1').expect(302)).headers.location).toBe(
      'https://new.example',
    );
  });

  it('unknown code is cached as a miss for 60 s, then a new link appears after invalidate', async () => {
    await get('/api/v1/r/later-1').expect(404);
    const key = LinkCacheService.key('later-1');
    await waitFor(
      () => redis.get(key),
      (v) => v !== null,
    );
    expect(await redis.get(key)).toBe('0');
    expect(await redis.ttl(key)).toBeLessThanOrEqual(60);

    await link('later-1');
    await get('/api/v1/r/later-1').expect(404); // still the cached miss
    await app.get(LinkCacheService).invalidate(['later-1']); // what Links API does on create
    await get('/api/v1/r/later-1').expect(302);
  });

  it('cached states are honoured (inactive stays 410 from cache)', async () => {
    await link('state-1', { isActive: false });
    await get('/api/v1/r/state-1').expect(410);
    await waitFor(
      () => redis.get('link:state-1'),
      (v) => v !== null,
    );
    await systemScope(db.m.Link.deleteMany({}));
    await get('/api/v1/r/state-1').expect(410);
  });

  it('a link blocked while a redirect is reading it is not cached with its old state', async () => {
    await link('race-1');
    const repo = app.get(LinksRepository);
    const real = repo.findForRedirect.bind(repo);
    const spy = jest.spyOn(repo, 'findForRedirect').mockImplementationOnce(async (code) => {
      const old = await real(code);
      // Between this read and the cache write, moderation blocks the link.
      await systemScope(db.m.Link.updateOne({ code }, { $set: { status: 'blocked' } }));
      await app.get(LinkCacheService).invalidate([code]);
      return old;
    });
    await get('/api/v1/r/race-1').expect(302); // this one had already read the old state
    spy.mockRestore();
    await new Promise((r) => setTimeout(r, 100));
    expect(await redis.get('link:race-1')).toBeNull();
    await get('/api/v1/r/race-1').expect(410);
  });

  it('an invalidation that Redis refused is repeated until it works', async () => {
    await link('retry-1');
    await get('/api/v1/r/retry-1').expect(302);
    await waitFor(
      () => redis.get('link:retry-1'),
      (v) => v !== null,
    );
    await systemScope(db.m.Link.updateOne({ code: 'retry-1' }, { $set: { isActive: false } }));
    const down = () => {
      throw new Error("Stream isn't writeable");
    };
    const client = app.get<Redis>(REDIS);
    const spies = [
      jest.spyOn(client, 'del').mockImplementation(down as never),
      jest.spyOn(client, 'multi').mockImplementation(down as never),
    ];
    expect(await app.get(LinkCacheService).invalidate(['retry-1'])).toBe(false);
    spies.forEach((s) => s.mockRestore());
    const gone = await waitFor(
      () => redis.get('link:retry-1'),
      (v) => v === null,
      INVALIDATE_RETRY_MS + 3000,
    );
    expect(gone).toBeNull();
    await get('/api/v1/r/retry-1').expect(410);
  });

  it('a corrupt cache value falls back to MongoDB', async () => {
    await link('junk-1');
    await redis.set('link:junk-1', '{not json');
    await get('/api/v1/r/junk-1').expect(302);
  });
});

describe('click recording (BullMQ → worker)', () => {
  it('records an anonymised click and increments clickCount', async () => {
    const doc = await link('click-1');
    await request(app.getHttpServer())
      .get('/api/v1/r/click-1')
      .set('x-forwarded-for', '203.0.113.7')
      .set('user-agent', IPHONE_SAFARI)
      .set('cf-ipcountry', 'th')
      .set('referer', 'https://www.facebook.com/some/path?fbclid=secret')
      .expect(302);

    const clicks = await waitFor(
      () => systemScope(db.m.Click.find({ 'meta.linkId': doc._id })).lean(),
      (c) => c.length === 1,
    );
    expect(clicks).toHaveLength(1);
    const c = clicks[0]!;
    expect(String(c.meta.userId)).toBe(String(owner));
    expect(c.ipHash).toBe(app.get(IpHasher).hash('203.0.113.7'));
    expect(JSON.stringify(c)).not.toContain('203.0.113.7');
    expect(c).toMatchObject({
      country: 'TH',
      device: 'mobile',
      browser: 'Safari',
      referrer: 'facebook.com',
    });
    expect(
      await waitFor(
        () => clickCount('click-1'),
        (n) => n === 1,
      ),
    ).toBe(1);
  });

  it('missing CF-IPCountry → unknown country, missing Referer → direct', async () => {
    const doc = await link('click-2');
    await get('/api/v1/r/click-2').expect(302);
    const [c] = await waitFor(
      () => systemScope(db.m.Click.find({ 'meta.linkId': doc._id })).lean(),
      (x) => x.length === 1,
    );
    expect(c).toMatchObject({ country: 'ZZ', referrer: 'direct', device: 'desktop' });
  });

  it('many clicks are written in batches and counted exactly', async () => {
    await link('burst-1');
    await Promise.all(Array.from({ length: 60 }, () => get('/api/v1/r/burst-1').expect(302)));
    expect(
      await waitFor(
        () => clickCount('burst-1'),
        (n) => n === 60,
        10_000,
      ),
    ).toBe(60);
    expect(await systemScope(db.m.Click.countDocuments({}))).toBe(60);
  });

  it('obvious bots, link previews and HEAD requests are not counted', async () => {
    await link('bot-1');
    for (const ua of [
      'Googlebot/2.1 (+http://www.google.com/bot.html)',
      'facebookexternalhit/1.1',
      'curl/8.5.0',
      '',
    ]) {
      await request(app.getHttpServer()).get('/api/v1/r/bot-1').set('user-agent', ua).expect(302);
    }
    await request(app.getHttpServer())
      .head('/api/v1/r/bot-1')
      .set('user-agent', CHROME_MAC)
      .expect(302);
    await get('/api/v1/r/bot-1').expect(302); // one human
    expect(
      await waitFor(
        () => clickCount('bot-1'),
        (n) => n === 1,
      ),
    ).toBe(1);
    await new Promise((r) => setTimeout(r, 200));
    expect(await clickCount('bot-1')).toBe(1);
  });

  it('flagged link: the warning page is not a click, continuing is', async () => {
    await link('warn-c', { status: 'flagged' });
    const ip = nextIp();
    const page = await get('/api/v1/r/warn-c', ip).expect(200);
    const go = /href="\?go=([^"]+)"/.exec(page.text)![1];
    await get(`/api/v1/r/warn-c?go=${go}`, ip).expect(302);
    expect(
      await waitFor(
        () => clickCount('warn-c'),
        (n) => n === 1,
      ),
    ).toBe(1);
  });
});

describe('GET /api/v1/health', () => {
  it('200 ok with Mongo and Redis up, nothing sensitive', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toEqual({
      status: 'ok',
      mongo: 'up',
      redis: 'up',
      captcha: 'on',
      email: 'on',
    });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text).not.toMatch(/mongodb:|redis:\/\/|version/i);
  });
});

describe('rate limit: 300/min/IP', () => {
  it('the 301st redirect from one IP in a minute → 429 with Retry-After; other IPs unaffected', async () => {
    await link('rl-1');
    const ip = '192.0.2.50';
    for (let i = 0; i < 300; i += 50) {
      await Promise.all(Array.from({ length: 50 }, () => get('/api/v1/r/rl-1', ip).expect(302)));
    }
    const res = await get('/api/v1/r/rl-1', ip).set('accept', 'application/json').expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    await get('/api/v1/r/rl-1', '192.0.2.51').expect(302);
    // Counter keys hold the IP hash, never the IP.
    const keys = await redis.keys('rl:redirect:*');
    expect(keys.join()).not.toContain(ip);
  });

  it('IPv6: all addresses of one /64 share the limit, another /64 does not', async () => {
    await link('rl-6');
    const tail = (i: number) => `2001:db8:1:2::${(i + 1).toString(16)}`;
    for (let i = 0; i < 300; i += 50) {
      await Promise.all(
        Array.from({ length: 50 }, (_, j) => get('/api/v1/r/rl-6', tail(i + j)).expect(302)),
      );
    }
    await get('/api/v1/r/rl-6', '2001:db8:1:2:ffff::1').expect(429);
    await get('/api/v1/r/rl-6', '2001:db8:1:3::1').expect(302);
  });

  it('is a sliding 60 s window: blocked until the oldest hit is a minute old', async () => {
    const limiter = app.get(RedirectRateLimiter);
    const t0 = 1_000_000_000_000;
    for (let i = 0; i < 300; i++) expect((await limiter.hit('k-slide', t0 + i)).allowed).toBe(true);
    // a fixed window would reset here (new minute); the sliding log does not
    const blocked = await limiter.hit('k-slide', t0 + 59_000);
    expect(blocked).toEqual({ allowed: false, retryAfter: 1 });
    expect((await limiter.hit('k-slide', t0 + 60_000)).allowed).toBe(true); // the first hit is now 60 s old
    expect((await limiter.hit('k-slide', t0 + 60_000)).allowed).toBe(false);
    expect(await redis.zcard(RedirectRateLimiter.key('k-slide'))).toBe(300);
  });
});
