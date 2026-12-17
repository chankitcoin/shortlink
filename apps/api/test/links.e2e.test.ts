import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Types } from 'mongoose';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { systemScope } from '../src/database/owner-scope.plugin';
import { LinkSafetyRecheckService } from '../src/links/link-safety-recheck.service';
import {
  BLOCKED_DOMAINS_TTL_MS,
  BlockedDomainsService,
} from '../src/links/url-safety/blocked-domains.service';
import type { BlockedDomainsRepository } from '../src/database/repositories/blocked-domains.repository';
import { APP_URL, signUp, startApp, testConfig, TestApp } from './app-helpers';

jest.setTimeout(120_000);

let t: TestApp;
let a: { accessToken: string; userId: string };
let b: { accessToken: string; userId: string };
let n = 0;

const L = '/api/v1/links';
const LINK_KEYS = [
  'clickCount',
  'code',
  'createdAt',
  'id',
  'isActive',
  'originalUrl',
  'shortUrl',
  'status',
  'title',
  'updatedAt',
].sort();

const auth = (u: { accessToken: string }) => ({ Authorization: `Bearer ${u.accessToken}` });
const email = (tag: string) => `${tag}-${(n += 1)}@example.com`;

async function clearLimits(): Promise<void> {
  const keys = await t.redis.keys('rl:link:*');
  if (keys.length) await t.redis.del(...keys);
}

async function create(u: { accessToken: string }, body: Record<string, unknown>) {
  return t.http.post(L).set(auth(u)).send(body);
}

async function mustCreate(u: { accessToken: string }, body: Record<string, unknown>) {
  const res = await create(u, body);
  if (res.status !== 201) throw new Error(`create ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.link as { id: string; code: string; originalUrl: string; updatedAt: string };
}

function linkDoc(id: string) {
  return systemScope(t.db.m.Link.findOne({ _id: new Types.ObjectId(id) })).lean();
}

beforeAll(async () => {
  t = await startApp();
  a = await signUp(t, email('a'));
  b = await signUp(t, email('b'));
});

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await clearLimits();
  t.dns.records.clear();
  t.dns.failing.clear();
  t.safeBrowsing.verdicts.clear();
});

describe('create (API-LNK)', () => {
  it('LNK-01: 201 with exactly the contract fields, random base36 code, cache key dropped', async () => {
    const res = await create(a, { originalUrl: 'https://example.com/page?x=1', title: ' Hello ' });
    expect(res.status).toBe(201);
    const link = res.body.link;
    expect(Object.keys(link).sort()).toEqual(LINK_KEYS);
    expect(link.code).toMatch(/^[a-z0-9]{7}$/);
    expect(link.shortUrl).toBe(`${APP_URL}/${link.code}`);
    expect(link).toMatchObject({
      originalUrl: 'https://example.com/page?x=1',
      title: 'Hello',
      isActive: true,
      status: 'ok',
      clickCount: 0,
    });
    const doc = await linkDoc(link.id);
    expect(String(doc?.userId)).toBe(a.userId);
  });

  it('LNK-01: a cached "not found" for the new code is dropped', async () => {
    await t.redis.set('link:fresh-alias', 'NOT_FOUND');
    await mustCreate(a, { originalUrl: 'https://example.com/', alias: 'fresh-alias' });
    expect(await t.redis.exists('link:fresh-alias')).toBe(0);
  });

  it('LNK-02: unverified user gets 403 EMAIL_NOT_VERIFIED', async () => {
    const u = await signUp(t, email('unverified'), { verify: false });
    const res = await create(u, { originalUrl: 'https://example.com/' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    expect(await t.db.m.Link.countDocuments({ userId: new Types.ObjectId(u.userId) })).toBe(0);
  });

  it('401 without a token on every links route', async () => {
    const id = new Types.ObjectId().toHexString();
    for (const [method, path] of [
      ['post', L],
      ['get', L],
      ['get', `${L}/${id}`],
      ['patch', `${L}/${id}`],
      ['delete', `${L}/${id}`],
      ['get', `${L}/${id}/qr`],
    ] as const) {
      const res = await t.http[method](path).send({});
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    }
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'ftp://example.com/file',
    'mailto:a@example.com',
    'example.com/no-scheme',
    '//example.com/protocol-relative',
    'https://',
    'https://exa mple.com/',
    'https://example.com/a\r\nLocation: https://evil.test/',
  ])('LNK-03 / SEC-SSRF-10: %j is 400 URL_INVALID', async (originalUrl) => {
    const res = await create(a, { originalUrl });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('URL_INVALID');
  });

  it('LNK-04: 2048 characters is fine, 2049 is 400', async () => {
    const base = 'https://example.com/';
    const ok = base + 'a'.repeat(2048 - base.length);
    expect((await create(a, { originalUrl: ok })).status).toBe(201);
    const res = await create(a, { originalUrl: `${ok}a` });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('LNK-05: a valid alias becomes the code, lower-cased', async () => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/', alias: 'Dec-Promo_1' });
    expect(link.code).toBe('dec-promo_1');
  });

  it('LNK-06: alias taken by another user, by a deleted link or by a deleted account is 409', async () => {
    await mustCreate(b, { originalUrl: 'https://example.com/', alias: 'taken-by-b' });
    for (const alias of ['taken-by-b', 'TAKEN-BY-B']) {
      const res = await create(a, { originalUrl: 'https://example.com/', alias });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ALIAS_TAKEN');
    }

    const gone = await mustCreate(a, { originalUrl: 'https://example.com/', alias: 'deleted-one' });
    expect((await t.http.delete(`${L}/${gone.id}`).set(auth(a))).status).toBe(204);
    expect(
      (await create(b, { originalUrl: 'https://example.com/', alias: 'deleted-one' })).status,
    ).toBe(409);

    await t.db.m.RetiredCode.create({ code: 'retired-one' });
    const res = await create(a, { originalUrl: 'https://example.com/', alias: 'retired-one' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALIAS_TAKEN');
  });

  it.each([
    'app',
    'API',
    'Admin',
    'login',
    'register',
    'dashboard',
    'settings',
    'health',
    'links',
    '404',
    '500',
  ])('LNK-07: reserved alias %s is 400 ALIAS_RESERVED', async (alias) => {
    const res = await create(a, { originalUrl: 'https://example.com/', alias });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ALIAS_RESERVED');
  });

  it.each(['signin', 'Password', 'support', 'wallet', 'macdev'])(
    'LNK-09: forbidden alias %s is 400 ALIAS_RESERVED',
    async (alias) => {
      const res = await create(a, { originalUrl: 'https://example.com/', alias });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ALIAS_RESERVED');
    },
  );

  it.each([
    'a/b',
    '..',
    '../etc',
    'a%2Fb',
    'has space',
    ' padded',
    '😀😀😀',
    'ไทยไทย',
    'ab',
    'x'.repeat(33),
    '-dash',
    'under_',
    'r',
    '_next',
  ])('LNK-08: alias %j is 400 VALIDATION_ERROR', async (alias) => {
    const res = await create(a, { originalUrl: 'https://example.com/', alias });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('LNK-08: alias that is not a string is 400', async () => {
    const res = await create(a, { originalUrl: 'https://example.com/', alias: { $ne: null } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it.each([
    'https://bad.test/',
    'https://x.bad.test/path',
    'https://BAD.TEST./',
    'http://deep.sub.bad.test:8080/',
  ])('LNK-10 / SEC-SSRF-07: blocklisted %s is 400 URL_UNSAFE', async (originalUrl) => {
    const res = await create(a, { originalUrl });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('URL_UNSAFE');
  });

  it('LNK-10: notbad.test is not caught by the bad.test entry', async () => {
    expect((await create(a, { originalUrl: 'https://notbad.test/' })).status).toBe(201);
  });

  it('LNK-11: Safe Browsing "unsafe" is 400 URL_UNSAFE and nothing is stored', async () => {
    t.safeBrowsing.verdicts.set('phish.example', 'unsafe');
    const before = await t.db.m.Link.countDocuments({ userId: new Types.ObjectId(a.userId) });
    const res = await create(a, { originalUrl: 'https://phish.example/login' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('URL_UNSAFE');
    expect(await t.db.m.Link.countDocuments({ userId: new Types.ObjectId(a.userId) })).toBe(before);
  });

  it('LNK-12: Safe Browsing unreachable → 201 flagged, the re-check job settles it', async () => {
    t.safeBrowsing.verdicts.set('slow.example', 'unavailable');
    t.safeBrowsing.verdicts.set('later-bad.example', 'unavailable');
    const good = await mustCreate(a, { originalUrl: 'https://slow.example/' });
    const bad = await mustCreate(a, { originalUrl: 'https://later-bad.example/' });
    expect((await t.http.get(`${L}/${good.id}`).set(auth(a))).body.link.status).toBe('flagged');

    const recheck = t.app.get(LinkSafetyRecheckService);
    expect((await recheck.run()).ok).toBe(0); // still unreachable: stays flagged
    expect((await linkDoc(good.id))?.status).toBe('flagged');

    t.safeBrowsing.verdicts.set('slow.example', 'safe');
    t.safeBrowsing.verdicts.set('later-bad.example', 'unsafe');
    await t.redis.set(`link:${good.code}`, 'cached');
    await t.redis.set(`link:${bad.code}`, 'cached');
    const result = await recheck.run();
    expect(result).toMatchObject({ ok: 1, blocked: 1 });
    expect(await linkDoc(good.id)).toMatchObject({ status: 'ok', safetyCheckPending: false });
    expect(await linkDoc(bad.id)).toMatchObject({ status: 'blocked', safetyCheckPending: false });
    expect(await t.redis.exists(`link:${good.code}`, `link:${bad.code}`)).toBe(0);
    expect((await recheck.run()).checked).toBe(0);
  });

  it.each([
    { userId: '0123456789abcdef01234567' },
    { clickCount: 999 },
    { status: 'ok' },
    { code: 'mycode1' },
    { isActive: false },
    { deletedAt: null },
  ])('LNK-13 / SEC-IDOR-09: extra field %j is 400', async (extra) => {
    const res = await create(a, { originalUrl: 'https://example.com/', ...extra });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('LNK-14: 31st link in an hour is 429 with Retry-After', async () => {
    const u = await signUp(t, email('burst'));
    for (let i = 0; i < 30; i += 1) {
      expect((await create(u, { originalUrl: `https://example.com/${i}` })).status).toBe(201);
    }
    const res = await create(u, { originalUrl: 'https://example.com/31' });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(3000);
    expect(await t.db.m.Link.countDocuments({ userId: new Types.ObjectId(u.userId) })).toBe(30);
    // Another user is not affected.
    expect((await create(b, { originalUrl: 'https://example.com/b' })).status).toBe(201);
  });

  it('LNK-14: 101st link in a day is 429', async () => {
    const u = await signUp(t, email('daily'));
    await t.redis.set(`rl:link:d:${u.userId}`, 100, 'EX', 86_400);
    const res = await create(u, { originalUrl: 'https://example.com/' });
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(80_000);
  });

  it('LNK-15: 50 parallel creates all get different codes', async () => {
    const u1 = await signUp(t, email('par1'));
    const u2 = await signUp(t, email('par2'));
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        create(i % 2 ? u1 : u2, { originalUrl: `https://example.com/p${i}` }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(Array(50).fill(201));
    expect(new Set(results.map((r) => r.body.link.code)).size).toBe(50);
  });

  it.each([
    'https://short.test/abc',
    'https://SHORT.TEST/abc',
    'https://short.test:8443/abc',
    'https://short.test./abc',
    'http://www.short.test/abc',
  ])('LNK-16 / SEC-SSRF-08: own domain %s is 400 URL_SELF_REFERENCE', async (originalUrl) => {
    const res = await create(a, { originalUrl });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('URL_SELF_REFERENCE');
  });
});

describe('blockedDomains collection (LNK-10, SEC-SSRF-07)', () => {
  const blocked = () => t.app.get(BlockedDomainsService);

  afterEach(async () => {
    jest.restoreAllMocks();
    await t.db.m.BlockedDomain.deleteMany({});
    blocked().invalidate();
  });

  it.each([
    'https://dbbad.example/',
    'https://X.DBBAD.EXAMPLE./path',
    'http://deep.sub.dbbad.example:8080/',
    'https://bücher-db.test/',
    'https://xn--bcher-db-65a.test/',
  ])('a domain stored in the collection blocks %s with URL_UNSAFE', async (originalUrl) => {
    await t.db.m.BlockedDomain.create([
      { domain: 'dbbad.example', reason: 'test' },
      { domain: 'Bücher-DB.test.', reason: 'IDN entry' },
    ]);
    blocked().invalidate();
    const res = await create(a, { originalUrl });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('URL_UNSAFE');
  });

  it('a look-alike that is not a subdomain is allowed', async () => {
    await t.db.m.BlockedDomain.create({ domain: 'dbbad.example' });
    blocked().invalidate();
    expect((await create(a, { originalUrl: 'https://notdbbad.example/' })).status).toBe(201);
  });

  it('env URL_BLOCKLIST still applies alongside the collection', async () => {
    await t.db.m.BlockedDomain.create({ domain: 'dbbad.example' });
    blocked().invalidate();
    expect((await create(a, { originalUrl: 'https://x.bad.test/' })).body.error.code).toBe(
      'URL_UNSAFE',
    );
    expect((await create(a, { originalUrl: 'https://dbbad.example/' })).body.error.code).toBe(
      'URL_UNSAFE',
    );
  });

  it('a new entry takes effect after the cache TTL (~60 s), for create and PATCH', async () => {
    blocked().invalidate();
    const link = await mustCreate(a, { originalUrl: 'https://later.example/' }); // loads the cache
    await t.db.m.BlockedDomain.create({ domain: 'later.example' });
    expect((await create(a, { originalUrl: 'https://later.example/2' })).status).toBe(201);

    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + BLOCKED_DOMAINS_TTL_MS + 1000);
    expect((await create(a, { originalUrl: 'https://later.example/3' })).body.error?.code).toBe(
      'URL_UNSAFE',
    );
    const patch = await t.http
      .patch(`${L}/${link.id}`)
      .set(auth(a))
      .send({ originalUrl: 'https://www.later.example/' });
    expect(patch.status).toBe(400);
    expect(patch.body.error.code).toBe('URL_UNSAFE');
  });
});

describe('BlockedDomainsService cache (unit)', () => {
  function fakeRepo(lists: Array<string[] | Error>) {
    let call = 0;
    const repo = {
      calls: 0,
      async allDomains() {
        repo.calls += 1;
        const next = lists[Math.min(call++, lists.length - 1)];
        if (next instanceof Error) throw next;
        return next!;
      },
    };
    return repo;
  }
  const make = (repo: ReturnType<typeof fakeRepo>) =>
    new BlockedDomainsService(
      testConfig({ urlBlocklist: ['env.example'] }),
      repo as unknown as BlockedDomainsRepository,
    );

  afterEach(() => jest.restoreAllMocks());

  it('loads once for parallel checks and ignores junk entries', async () => {
    const repo = fakeRepo([['ok.example', 'http://junk/x', 'single', 'BAD.example.']]);
    const svc = make(repo);
    const results = await Promise.all(
      ['a.ok.example', 'bad.example', 'fine.example', 'env.example', 'junk'].map((h) =>
        svc.isBlocked(h),
      ),
    );
    expect(results).toEqual([true, true, false, true, false]);
    expect(repo.calls).toBe(1);
  });

  it('keeps the last list when a refresh fails; with no list at all it fails closed (503)', async () => {
    const repo = fakeRepo([['old.example'], new Error('mongo down')]);
    const svc = make(repo);
    expect(await svc.isBlocked('old.example')).toBe(true);
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + BLOCKED_DOMAINS_TTL_MS + 1);
    expect(await svc.isBlocked('old.example')).toBe(true);
    expect(repo.calls).toBe(2);

    const down = make(fakeRepo([new Error('mongo down')]));
    await expect(down.isBlocked('x.example')).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    // Env entries never need the database.
    expect(await down.isBlocked('env.example')).toBe(true);
  });
});

describe('SSRF (SEC-SSRF)', () => {
  it.each([
    'http://127.0.0.1/',
    'http://localhost/',
    'http://LOCALHOST./',
    'http://api.localhost/',
    'http://[::1]/',
    'http://0.0.0.0/',
    'http://10.1.2.3/',
    'http://172.16.0.1/',
    'http://172.31.255.255/',
    'http://192.168.1.1/',
    'http://100.64.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[fe80::1]/',
    'http://[fd00::1]/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0177.0.0.1/',
    'http://127.1/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:a00:1]/',
    'http://224.0.0.1/',
    'http://255.255.255.255/',
    'http://intranet/',
    'http://printer.local/',
    'http://db.internal/',
  ])('SSRF-01..04: %s is 400 URL_PRIVATE_NETWORK', async (originalUrl) => {
    const res = await create(a, { originalUrl });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('URL_PRIVATE_NETWORK');
  });

  it('a public IP literal is fine and is not looked up in DNS', async () => {
    t.dns.calls = [];
    expect((await create(a, { originalUrl: 'http://8.8.8.8/' })).status).toBe(201);
    expect(t.dns.calls).toEqual([]);
  });

  it('SSRF-05: a domain that resolves to a private address is refused', async () => {
    t.dns.records.set('internal.test', ['10.0.0.1']);
    t.dns.records.set('127.0.0.1.nip.io', ['127.0.0.1']);
    t.dns.records.set('mixed.test', ['93.184.216.34', '192.168.0.10']);
    t.dns.records.set('v6.test', ['2606:4700::1111', 'fd12::1']);
    for (const host of ['internal.test', '127.0.0.1.nip.io', 'mixed.test', 'v6.test']) {
      const res = await create(a, { originalUrl: `https://${host}/` });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('URL_PRIVATE_NETWORK');
    }
  });

  it('SSRF-05: unknown domain is 400 URL_INVALID, DNS failure is 503', async () => {
    const nx = await create(a, { originalUrl: 'https://nope.nxdomain.test/' });
    expect(nx.status).toBe(400);
    expect(nx.body.error.code).toBe('URL_INVALID');

    t.dns.failing.add('flaky.test');
    const down = await create(a, { originalUrl: 'https://flaky.test/' });
    expect(down.status).toBe(503);
    expect(down.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it.each([
    'https://short.test@evil.test/',
    'https://user:pass@example.com/',
    'https://evil.test\\@good.test/',
  ])('SSRF-06: %s (credentials or backslash) is 400 URL_INVALID', async (originalUrl) => {
    const res = await create(a, { originalUrl });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('URL_INVALID');
  });

  it('SSRF-07: IDN host is stored as punycode and a punycode blocklist entry still matches', async () => {
    const link = await mustCreate(a, { originalUrl: 'https://Bücher.example/Ä?q=ü' });
    expect(link.originalUrl).toBe('https://xn--bcher-kva.example/%C3%84?q=%C3%BC');

    const t2 = await startApp({ config: { urlBlocklist: ['xn--bcher-kva.test'] } });
    try {
      const u = await signUp(t2, email('idn'));
      for (const originalUrl of [
        'https://bücher.test/',
        'https://BÜCHER.test./',
        'https://xn--bcher-kva.test/',
      ]) {
        const res = await t2.http.post(L).set(auth(u)).send({ originalUrl });
        expect(res.body.error?.code).toBe('URL_UNSAFE');
      }
    } finally {
      await t2.close();
    }
  });

  it('SSRF-09: the destination itself is never contacted, only DNS and Safe Browsing', async () => {
    t.dns.calls = [];
    t.safeBrowsing.calls = [];
    await mustCreate(a, { originalUrl: 'https://only-checked.example/path' });
    expect(t.dns.calls).toEqual(['only-checked.example']);
    expect(t.safeBrowsing.calls).toEqual(['https://only-checked.example/path']);
  });

  it('SSRF-10: encoded CR/LF stays encoded in the stored URL', async () => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/a%0d%0aSet-Cookie:x=1' });
    expect(link.originalUrl).not.toMatch(/[\r\n]/);
    expect(link.originalUrl).toBe('https://example.com/a%0d%0aSet-Cookie:x=1');
  });
});

describe('list (API-LST)', () => {
  let u: { accessToken: string; userId: string };
  let ids: string[];

  beforeAll(async () => {
    u = await signUp(t, email('lister'));
    ids = [];
    for (const [i, title] of ['Alpha promo', 'Beta', 'Gamma promo'].entries()) {
      ids.push((await mustCreate(u, { originalUrl: `https://example.com/l${i}`, title })).id);
    }
    await mustCreate(b, { originalUrl: 'https://example.com/b-promo', title: 'Alpha promo' });
    await systemScope(
      t.db.m.Link.updateOne(
        { _id: new Types.ObjectId(ids[1]) },
        { $set: { clickCount: 50, status: 'flagged' } },
      ),
    );
    await systemScope(
      t.db.m.Link.updateOne({ _id: new Types.ObjectId(ids[2]) }, { $set: { clickCount: 5 } }),
    );
  });

  it('LST-01: defaults, own links only, newest first', async () => {
    const res = await t.http.get(L).set(auth(u));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 3, page: 1 });
    expect(res.body.items.map((l: { id: string }) => l.id)).toEqual([...ids].reverse());
    expect(Object.keys(res.body.items[0]).sort()).toEqual(LINK_KEYS);
  });

  it('LST-02: limit 100 is fine; 101, 0, -1, abc, 1.5 are 400', async () => {
    expect((await t.http.get(`${L}?limit=100`).set(auth(u))).status).toBe(200);
    for (const limit of ['101', '0', '-1', 'abc', '1.5', '']) {
      const res = await t.http.get(`${L}?limit=${limit}`).set(auth(u));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('LST-03: paging past the end gives an empty page with the right total', async () => {
    const p2 = await t.http.get(`${L}?limit=2&page=2`).set(auth(u));
    expect(p2.body.items).toHaveLength(1);
    const res = await t.http.get(`${L}?page=9`).set(auth(u));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ items: [], total: 3, page: 9 });
  });

  it("LST-04 / SEC-IDOR-06: search finds only the caller's matches", async () => {
    const res = await t.http.get(`${L}?q=promo`).set(auth(u));
    expect(res.body.total).toBe(2);
    expect(res.body.items.map((l: { id: string }) => l.id).sort()).toEqual([ids[0], ids[2]].sort());
  });

  it('LST-05: status filter; unknown status is 400', async () => {
    const res = await t.http.get(`${L}?status=flagged`).set(auth(u));
    expect(res.body.items.map((l: { id: string }) => l.id)).toEqual([ids[1]]);
    expect((await t.http.get(`${L}?status=deleted`).set(auth(u))).status).toBe(400);
  });

  it('LST-06: sort by clickCount works, other fields are 400', async () => {
    const res = await t.http.get(`${L}?sort=-clickCount`).set(auth(u));
    expect(res.body.items.map((l: { clickCount: number }) => l.clickCount)).toEqual([50, 5, 0]);
    const asc = await t.http.get(`${L}?sort=createdAt`).set(auth(u));
    expect(asc.body.items.map((l: { id: string }) => l.id)).toEqual(ids);
    for (const sort of ['userId', 'passwordHash', '-originalUrl', 'createdAt;drop']) {
      expect((await t.http.get(`${L}?sort=${sort}`).set(auth(u))).status).toBe(400);
    }
  });

  it.each([
    'q[$ne]=x',
    'q[$regex]=.*',
    'status[$in][]=blocked',
    'sort[$where]=1',
    'q=a&q=b',
    'userId=' + '0'.repeat(24),
  ])('LST-07 / SEC-NOSQL-03 / SEC-IDOR-09: ?%s is 400', async (qs) => {
    const res = await t.http.get(`${L}?${qs}`).set(auth(u));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('SEC-NOSQL-06: regex-looking search text is plain text and fast', async () => {
    const started = Date.now();
    const res = await t.http.get(`${L}?q=${encodeURIComponent('(a+)+$')}`).set(auth(u));
    expect(res.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('list isActive filter (API-LST-08)', () => {
  let u: { accessToken: string; userId: string };
  const id: Record<string, string> = {};
  const list = async (qs: string) => {
    const res = await t.http.get(`${L}?${qs}`).set(auth(u));
    expect(res.status).toBe(200);
    return {
      total: res.body.total as number,
      ids: (res.body.items as { id: string; isActive: boolean }[]).map((l) => l.id),
      active: (res.body.items as { isActive: boolean }[]).map((l) => l.isActive),
    };
  };
  const disable = async (linkId: string, owner = u) => {
    const res = await t.http.patch(`${L}/${linkId}`).set(auth(owner)).send({ isActive: false });
    expect(res.status).toBe(200);
  };

  beforeAll(async () => {
    await clearLimits();
    u = await signUp(t, email('active-filter'));
    const other = await signUp(t, email('active-other'));
    const rows: [string, string][] = [
      ['onPromo', 'On promo'],
      ['offPlain', 'Off plain'],
      ['offPromo', 'Off promo'],
      ['onFlagged', 'On flagged promo'],
      ['offDeleted', 'Off deleted promo'],
    ];
    for (const [key, title] of rows) {
      id[key] = (await mustCreate(u, { originalUrl: `https://example.com/${key}`, title })).id;
    }
    for (const key of ['offPlain', 'offPromo', 'offDeleted']) await disable(id[key]!);
    for (const [key, clickCount] of [
      ['offPromo', 7],
      ['onFlagged', 0],
    ] as const) {
      await systemScope(
        t.db.m.Link.updateOne(
          { _id: new Types.ObjectId(id[key]) },
          { $set: { status: 'flagged', clickCount } },
        ),
      );
    }
    expect((await t.http.delete(`${L}/${id.offDeleted}`).set(auth(u))).status).toBe(204);
    // another user's disabled link must never show up
    const theirs = await mustCreate(other, {
      originalUrl: 'https://example.com/x',
      title: 'Off promo',
    });
    await disable(theirs.id, other);
  });

  it('false = disabled only, true = active only, omitted = both; deleted and foreign links never', async () => {
    const off = await list('isActive=false');
    expect(off.ids).toEqual([id.offPromo, id.offPlain]);
    expect(off.total).toBe(2);
    expect(off.active).toEqual([false, false]);
    const on = await list('isActive=true');
    expect(on.ids).toEqual([id.onFlagged, id.onPromo]);
    expect(on.active).toEqual([true, true]);
    expect((await list('')).total).toBe(4);
  });

  it('combines with q, status, sort and paging (total is the filtered count)', async () => {
    expect((await list('isActive=false&q=promo')).ids).toEqual([id.offPromo]);
    expect((await list('isActive=true&status=flagged')).ids).toEqual([id.onFlagged]);
    expect((await list('isActive=false&status=ok')).ids).toEqual([id.offPlain]);
    expect((await list('isActive=true&q=promo&status=ok')).ids).toEqual([id.onPromo]);
    expect((await list('isActive=false&sort=-clickCount')).ids).toEqual([id.offPromo, id.offPlain]);
    expect((await list('isActive=false&sort=createdAt')).ids).toEqual([id.offPlain, id.offPromo]);
    const p2 = await list('isActive=false&limit=1&page=2');
    expect(p2).toMatchObject({ total: 2, ids: [id.offPlain] });
  });

  it('a re-enabled link moves back to the active list', async () => {
    const res = await t.http.patch(`${L}/${id.offPlain}`).set(auth(u)).send({ isActive: true });
    expect(res.status).toBe(200);
    expect((await list('isActive=false')).ids).toEqual([id.offPromo]);
    expect((await list('isActive=true')).ids).toContain(id.offPlain);
    await disable(id.offPlain!);
  });

  it.each([
    'isActive=1',
    'isActive=0',
    'isActive=yes',
    'isActive=TRUE',
    'isActive=',
    'isActive=true&isActive=false',
    'isActive[$ne]=true',
    'isActive[$exists]=1',
  ])('?%s is 400 VALIDATION_ERROR', async (qs) => {
    const res = await t.http.get(`${L}?${qs}`).set(auth(u));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('get / patch / delete (API-ID)', () => {
  it('ID-01..03: own link 200; malformed or unknown id 404 (never 500)', async () => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/id' });
    expect((await t.http.get(`${L}/${link.id}`).set(auth(a))).body.link.id).toBe(link.id);
    for (const id of [
      'abc',
      encodeURIComponent('{"$ne":null}'),
      new Types.ObjectId().toHexString(),
      `${link.id}x`,
    ]) {
      const res = await t.http.get(`${L}/${id}`).set(auth(a));
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('ID-04 / ID-10: PATCH originalUrl re-checks the URL, drops the cache, bumps updatedAt', async () => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/old' });
    await t.redis.set(`link:${link.code}`, 'cached');
    await new Promise((r) => setTimeout(r, 5));
    const res = await t.http
      .patch(`${L}/${link.id}`)
      .set(auth(a))
      .send({ originalUrl: 'https://example.org/new' });
    expect(res.status).toBe(200);
    expect(res.body.link.originalUrl).toBe('https://example.org/new');
    expect(new Date(res.body.link.updatedAt).getTime()).toBeGreaterThan(
      new Date(link.updatedAt).getTime(),
    );
    expect(await t.redis.exists(`link:${link.code}`)).toBe(0);

    for (const [originalUrl, code] of [
      ['http://169.254.169.254/', 'URL_PRIVATE_NETWORK'],
      ['https://bad.test/', 'URL_UNSAFE'],
      ['javascript:alert(1)', 'URL_INVALID'],
      ['https://short.test/x', 'URL_SELF_REFERENCE'],
    ]) {
      const bad = await t.http.patch(`${L}/${link.id}`).set(auth(a)).send({ originalUrl });
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe(code);
    }
    expect((await linkDoc(link.id))?.originalUrl).toBe('https://example.org/new');
  });

  it('ID-04: PATCH to a URL Safe Browsing cannot check makes it flagged; a blocked link stays blocked', async () => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/sb' });
    t.safeBrowsing.verdicts.set('unknown.example', 'unavailable');
    const res = await t.http
      .patch(`${L}/${link.id}`)
      .set(auth(a))
      .send({ originalUrl: 'https://unknown.example/' });
    expect(res.body.link.status).toBe('flagged');
    expect((await linkDoc(link.id))?.safetyCheckPending).toBe(true);

    await systemScope(
      t.db.m.Link.updateOne(
        { _id: new Types.ObjectId(link.id) },
        { $set: { status: 'blocked', safetyCheckPending: false } },
      ),
    );
    const again = await t.http
      .patch(`${L}/${link.id}`)
      .set(auth(a))
      .send({ originalUrl: 'https://example.com/clean' });
    expect(again.status).toBe(200);
    expect(again.body.link.status).toBe('blocked');
  });

  it('ID-05: PATCH isActive and title drop the cache', async () => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/active' });
    await t.redis.set(`link:${link.code}`, 'cached');
    const res = await t.http
      .patch(`${L}/${link.id}`)
      .set(auth(a))
      .send({ isActive: false, title: 'Off' });
    expect(res.body.link).toMatchObject({ isActive: false, title: 'Off' });
    expect(await t.redis.exists(`link:${link.code}`)).toBe(0);
  });

  it.each([
    { code: 'newcode1' },
    { userId: '0'.repeat(24) },
    { clickCount: 1 },
    { status: 'ok' },
    { isActive: 'false' },
    { title: { $set: 'x' } },
  ])('ID-06: PATCH %j is 400', async (body) => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/patch' });
    const res = await t.http.patch(`${L}/${link.id}`).set(auth(a)).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('PATCH originalUrl shares the 30/hour quota with create; title/isActive do not count', async () => {
    const u = await signUp(t, email('patch-quota'));
    const link = await mustCreate(u, { originalUrl: 'https://example.com/q0' });
    for (let i = 1; i < 30; i += 1) {
      const res = await t.http
        .patch(`${L}/${link.id}`)
        .set(auth(u))
        .send({ originalUrl: `https://example.com/q${i}` });
      expect(res.status).toBe(200);
    }
    const over = await t.http
      .patch(`${L}/${link.id}`)
      .set(auth(u))
      .send({ originalUrl: 'https://example.com/q30' });
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('RATE_LIMITED');
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    expect((await linkDoc(link.id))?.originalUrl).toBe('https://example.com/q29');
    expect((await create(u, { originalUrl: 'https://example.com/new' })).status).toBe(429);

    const meta = await t.http
      .patch(`${L}/${link.id}`)
      .set(auth(u))
      .send({ title: 'still ok', isActive: false });
    expect(meta.status).toBe(200);
  });

  it('PATCH originalUrl is 429 once the daily quota is used', async () => {
    const u = await signUp(t, email('patch-daily'));
    const link = await mustCreate(u, { originalUrl: 'https://example.com/d0' });
    await t.redis.set(`rl:link:d:${u.userId}`, 100, 'EX', 86_400);
    const res = await t.http
      .patch(`${L}/${link.id}`)
      .set(auth(u))
      .send({ originalUrl: 'https://example.com/d1' });
    expect(res.status).toBe(429);
  });

  it("PATCH on another user's link is 404 and does not use the caller's quota", async () => {
    const owner = await mustCreate(a, { originalUrl: 'https://example.com/owned' });
    const u = await signUp(t, email('patch-idor'));
    await t.http
      .patch(`${L}/${owner.id}`)
      .set(auth(u))
      .send({ originalUrl: 'https://example.com/x' });
    expect(await t.redis.get(`rl:link:h:${u.userId}`)).toBeNull();
  });

  it('ID-07: empty PATCH is 400', async () => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/empty' });
    const res = await t.http.patch(`${L}/${link.id}`).set(auth(a)).send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('ID-08 / ID-09: DELETE is a soft delete, drops the cache, second DELETE is 404', async () => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/del' });
    await t.redis.set(`link:${link.code}`, 'cached');
    expect((await t.http.delete(`${L}/${link.id}`).set(auth(a))).status).toBe(204);
    expect(await t.redis.exists(`link:${link.code}`)).toBe(0);
    expect((await linkDoc(link.id))?.deletedAt).toBeInstanceOf(Date);
    expect((await t.http.get(`${L}/${link.id}`).set(auth(a))).status).toBe(404);
    expect((await t.http.delete(`${L}/${link.id}`).set(auth(a))).status).toBe(404);
    expect((await t.http.patch(`${L}/${link.id}`).set(auth(a)).send({ title: 'x' })).status).toBe(
      404,
    );
    const list = await t.http.get(`${L}?limit=100`).set(auth(a));
    expect(list.body.items.some((l: { id: string }) => l.id === link.id)).toBe(false);
  });
});

describe('QR (API-QR)', () => {
  it('QR-01: PNG decodes to the short URL', async () => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/qr', alias: 'qr-test' });
    const res = await t.http.get(`${L}/${link.id}/qr?format=png`).set(auth(a)).buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    const png = PNG.sync.read(res.body as Buffer);
    const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    expect(decoded?.data).toBe(`${APP_URL}/qr-test`);
  });

  it('QR-01 / QR-03: SVG has no script and no title text', async () => {
    const link = await mustCreate(a, {
      originalUrl: 'https://example.com/qr-svg',
      title: '<script>alert(1)</script>',
    });
    const res = await t.http
      .get(`${L}/${link.id}/qr?format=svg`)
      .set(auth(a))
      .buffer(true)
      .parse((r, cb) => {
        let data = '';
        r.on('data', (c: Buffer) => (data += c.toString()));
        r.on('end', () => cb(null, data));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^image\/svg\+xml/);
    const svg = res.body as string;
    expect(svg).toMatch(/^<svg/);
    expect(svg).not.toMatch(/script|alert|<a\b|on\w+=/i);
  });

  it('QR-02: no format gives PNG, an unknown format is 400', async () => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/qr2' });
    expect((await t.http.get(`${L}/${link.id}/qr`).set(auth(a))).headers['content-type']).toBe(
      'image/png',
    );
    const res = await t.http.get(`${L}/${link.id}/qr?format=gif`).set(auth(a));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('IDOR (SEC-IDOR)', () => {
  it("IDOR-01..04: user B cannot read, change, delete or QR user A's link; A's cache stays", async () => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/mine', title: 'A' });
    await t.redis.set(`link:${link.code}`, 'cached');
    const before = await linkDoc(link.id);

    const calls = [
      t.http.get(`${L}/${link.id}`).set(auth(b)),
      t.http
        .patch(`${L}/${link.id}`)
        .set(auth(b))
        .send({ originalUrl: 'https://evil.example/', title: 'B' }),
      t.http.patch(`${L}/${link.id}`).set(auth(b)).send({ isActive: false }),
      t.http.delete(`${L}/${link.id}`).set(auth(b)),
      t.http.get(`${L}/${link.id}/qr`).set(auth(b)),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    expect(await linkDoc(link.id)).toEqual(before);
    expect(await t.redis.get(`link:${link.code}`)).toBe('cached');
  });

  it('IDOR-11: every route with :id answers 404 to another user (found from the router)', async () => {
    const link = await mustCreate(a, { originalUrl: 'https://example.com/router' });
    const express = t.app.getHttpAdapter().getInstance() as {
      router?: { stack: Layer[] };
      _router?: { stack: Layer[] };
    };
    type Layer = { route?: { path: string; methods: Record<string, boolean> } };
    const stack = (express.router ?? express._router)?.stack ?? [];
    const routes = stack
      .filter((l) => l.route?.path.includes(':id'))
      .flatMap((l) => Object.keys(l.route!.methods).map((m) => [m, l.route!.path] as const));
    const linkRoutes = routes.filter(([, p]) => p.startsWith('/api/v1/links/'));
    expect(linkRoutes.length).toBeGreaterThanOrEqual(4);

    for (const [method, path] of routes) {
      const url = path.replace(':id', link.id);
      const res = await (
        t.http as unknown as Record<string, (u: string) => import('supertest').Test>
      )[method]!(url)
        .set(auth(b))
        .send({ title: 'B' });
      expect({ method, path, status: res.status }).toEqual({ method, path, status: 404 });
    }
    expect((await linkDoc(link.id))?.title).toBe('');
  });

  it('IDOR-10: the links module never touches a Mongoose model directly', () => {
    const dir = join(__dirname, '..', 'src', 'links');
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts')) files.push(p);
      }
    };
    walk(dir);
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) {
      const src = readFileSync(file, 'utf8');
      expect({
        file,
        hit: /InjectModel|getModelToken|\.model\b|systemScope|findById\(\s*id/.test(src),
      }).toEqual({
        file,
        hit: false,
      });
    }
  });
});
