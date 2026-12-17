/**
 * Analytics API: GET /links/:id/stats and GET /stats/overview (test plan §2.11, SEC-IDOR-05/07).
 * Runs on the real app (api harness). The service clock is pinned to NOW, a date after the real
 * one, so the raw clicks inserted here are never touched by the 90-day TTL during the run.
 */
import { Types } from 'mongoose';
import {
  api,
  ApiContext,
  bearer,
  createUser,
  expectError,
  mustCreateLink,
  startApi,
  TestUser,
} from './api/harness';
import { StatsService } from '../src/stats/stats.service';
import { StatsRollupService } from '../src/stats/stats-rollup.service';
import { parseDay } from '../src/stats/bangkok-day';

const { ObjectId } = Types;
const NOW = Date.parse('2027-06-01T05:00:00Z'); // 12:00 in Bangkok
/** Bangkok wall-clock time → Date. */
const bkk = (s: string) => new Date(`${s}+07:00`);

let ctx: ApiContext;
let alice: TestUser;
let bob: TestUser;

interface ClickSeed {
  at: string;
  country?: string;
  device?: string;
  browser?: string;
  referrer?: string;
}

async function clicks(user: TestUser, linkId: string, seeds: ClickSeed[]) {
  await ctx.db.collection('clicks').insertMany(
    seeds.map(({ at, ...rest }) => ({
      timestamp: bkk(at),
      meta: { linkId: new ObjectId(linkId), userId: new ObjectId(user.id) },
      ...rest,
    })),
  );
}
const times = (n: number, seed: ClickSeed) => Array.from({ length: n }, () => ({ ...seed }));

const get = (user: TestUser | null, path: string) => {
  const req = ctx.http.get(api(path));
  return user ? req.set(bearer(user.accessToken)) : req;
};

beforeAll(async () => {
  ctx = await startApi();
  ctx.app.get(StatsService).now = () => NOW;
});
afterAll(async () => {
  await ctx?.close();
});
beforeEach(async () => {
  await ctx.reset();
  alice = await createUser(ctx);
  bob = await createUser(ctx);
});

describe('GET /links/:id/stats', () => {
  it('API-ST-01/06/10: zero-filled series and sorted [{key,count}] breakdowns', async () => {
    const link = await mustCreateLink(ctx, alice);
    await clicks(alice, link.id, [
      ...times(3, {
        at: '2027-05-26T10:00:00',
        country: 'TH',
        device: 'mobile',
        browser: 'LINE',
        referrer: 'line.me',
      }),
      ...times(2, {
        at: '2027-05-28T10:00:00',
        country: 'JP',
        device: 'desktop',
        browser: 'Chrome',
        referrer: 'direct',
      }),
      {
        at: '2027-05-28T11:00:00',
        country: 'TH',
        device: 'mobile',
        browser: 'Safari',
        referrer: '$x',
      },
      { at: '2027-06-01T09:00:00', referrer: '__proto__' }, // missing fields fall back
    ]);

    const res = await get(alice, `/links/${link.id}/stats?from=2027-05-26&to=2027-06-01`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(res.body.series).toEqual([
      { date: '2027-05-26', clicks: 3 },
      { date: '2027-05-27', clicks: 0 },
      { date: '2027-05-28', clicks: 3 },
      { date: '2027-05-29', clicks: 0 },
      { date: '2027-05-30', clicks: 0 },
      { date: '2027-05-31', clicks: 0 },
      { date: '2027-06-01', clicks: 1 },
    ]);
    expect(res.body.byCountry).toEqual([
      { key: 'TH', count: 4 },
      { key: 'JP', count: 2 },
      { key: 'ZZ', count: 1 },
    ]);
    expect(res.body.byDevice).toEqual([
      { key: 'mobile', count: 4 },
      { key: 'desktop', count: 2 },
      { key: 'other', count: 1 },
    ]);
    expect(res.body.byBrowser).toEqual([
      { key: 'LINE', count: 3 },
      { key: 'Chrome', count: 2 },
      { key: 'Other', count: 1 },
      { key: 'Safari', count: 1 },
    ]);
    expect(res.body.byReferrer).toEqual([
      { key: 'line.me', count: 3 },
      { key: 'direct', count: 2 },
      { key: '$x', count: 1 },
      { key: '__proto__', count: 1 },
    ]);
    // API-ST-08: nothing like an IP or its hash in the output
    expect(JSON.stringify(res.body)).not.toMatch(/ipHash|\d+\.\d+\.\d+\.\d+/);
  });

  it('no clicks: every day 0 and empty breakdowns', async () => {
    const link = await mustCreateLink(ctx, alice);
    const res = await get(alice, `/links/${link.id}/stats?from=2027-05-31&to=2027-06-01`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      series: [
        { date: '2027-05-31', clicks: 0 },
        { date: '2027-06-01', clicks: 0 },
      ],
      byCountry: [],
      byDevice: [],
      byBrowser: [],
      byReferrer: [],
    });
  });

  it('API-ST-02: 23:59 and 00:01 Bangkok time fall on different days (not UTC)', async () => {
    const link = await mustCreateLink(ctx, alice);
    await clicks(alice, link.id, [
      { at: '2027-05-30T23:59:00' },
      { at: '2027-05-31T00:01:00' },
      { at: '2027-05-31T06:59:00' }, // 23:59 UTC of the 30th
    ]);
    const res = await get(alice, `/links/${link.id}/stats?from=2027-05-30&to=2027-05-31`);
    expect(res.body.series).toEqual([
      { date: '2027-05-30', clicks: 1 },
      { date: '2027-05-31', clicks: 2 },
    ]);
  });

  it('API-ST-03/04: old days come from linkDailyStats, recent days from raw clicks, no double count', async () => {
    const link = await mustCreateLink(ctx, alice);
    // NOW = 2027-06-01 → raw window starts 2027-03-05 (89 days incl. today)
    await clicks(alice, link.id, [
      ...times(2, { at: '2027-03-03T10:00:00', country: 'TH' }),
      ...times(3, { at: '2027-03-04T10:00:00', country: 'JP' }),
      ...times(4, { at: '2027-03-05T10:00:00', country: 'TH' }),
      ...times(5, { at: '2027-03-06T10:00:00', country: 'US' }),
    ]);
    const rollup = ctx.app.get(StatsRollupService);
    for (const d of ['2027-03-03', '2027-03-04', '2027-03-05', '2027-03-06']) {
      await rollup.rollupDay(parseDay(d)!);
    }
    // Raw clicks of the old days are gone (TTL); the rollup must still answer for them.
    await ctx.db
      .collection('clicks')
      .deleteMany({ timestamp: { $lt: bkk('2027-03-05T00:00:00') } });

    const res = await get(alice, `/links/${link.id}/stats?from=2027-03-03&to=2027-03-06`);
    expect(res.status).toBe(200);
    expect(res.body.series).toEqual([
      { date: '2027-03-03', clicks: 2 },
      { date: '2027-03-04', clicks: 3 },
      { date: '2027-03-05', clicks: 4 },
      { date: '2027-03-06', clicks: 5 },
    ]);
    expect(res.body.byCountry).toEqual([
      { key: 'TH', count: 6 },
      { key: 'US', count: 5 },
      { key: 'JP', count: 3 },
    ]);
  });

  it('API-ST-05: invalid ranges are 400 VALIDATION_ERROR', async () => {
    const link = await mustCreateLink(ctx, alice);
    const bad = [
      '',
      '?from=2027-05-01',
      '?from=2027-5-1&to=2027-05-02',
      '?from=2027-02-30&to=2027-03-01',
      '?from=2027-05-02&to=2027-05-01',
      '?from=2017-01-01&to=2027-01-01',
      '?from=2026-01-01&to=2027-01-02', // 367 days
      '?from[$ne]=x&to=2027-05-01',
      '?from=2027-05-01&to=2027-05-02&userId=' + bob.id,
    ];
    for (const q of bad) {
      expectError(await get(alice, `/links/${link.id}/stats${q}`), 400, 'VALIDATION_ERROR');
      expectError(await get(alice, `/stats/overview${q}`), 400, 'VALIDATION_ERROR');
    }
    // 366 days is the longest accepted range
    expect((await get(alice, `/stats/overview?from=2026-06-01&to=2027-06-01`)).status).toBe(200);
  });

  it('SEC-IDOR-05: another user, deleted, unknown or malformed id → 404; no token → 401', async () => {
    const bobLink = await mustCreateLink(ctx, bob);
    await clicks(bob, bobLink.id, [{ at: '2027-05-30T10:00:00', referrer: 'secret.example' }]);
    const q = '?from=2027-05-30&to=2027-05-31';
    const res = await get(alice, `/links/${bobLink.id}/stats${q}`);
    expectError(res, 404, 'NOT_FOUND');
    expect(JSON.stringify(res.body)).not.toMatch(/secret/);
    // ownership is checked before the range: no existence oracle through 400 vs 404
    expectError(await get(alice, `/links/${bobLink.id}/stats`), 404, 'NOT_FOUND');
    expectError(await get(alice, `/links/${bobLink.id}/stats?from=x&to=y`), 404, 'NOT_FOUND');
    expectError(
      await get(alice, `/links/${new ObjectId().toHexString()}/stats${q}`),
      404,
      'NOT_FOUND',
    );
    expectError(await get(alice, `/links/not-an-id/stats${q}`), 404, 'NOT_FOUND');
    expectError(await get(null, `/links/${bobLink.id}/stats${q}`), 401, 'UNAUTHORIZED');

    // positive control, then the owner deletes the link
    expect((await get(bob, `/links/${bobLink.id}/stats${q}`)).body.byReferrer).toEqual([
      { key: 'secret.example', count: 1 },
    ]);
    await ctx.http
      .delete(api(`/links/${bobLink.id}`))
      .set(bearer(bob.accessToken))
      .expect(204);
    expectError(await get(bob, `/links/${bobLink.id}/stats${q}`), 404, 'NOT_FOUND');
  });

  it('API-ST-09: results are cached for a short time (per user and range)', async () => {
    const link = await mustCreateLink(ctx, alice);
    const path = `/links/${link.id}/stats?from=2027-05-31&to=2027-06-01`;
    expect((await get(alice, path)).body.series[1].clicks).toBe(0);
    await clicks(alice, link.id, [{ at: '2027-06-01T08:00:00' }]);
    expect((await get(alice, path)).body.series[1].clicks).toBe(0);
    await ctx.flushRedis();
    expect((await get(alice, path)).body.series[1].clicks).toBe(1);
  });
});

describe('GET /stats/overview', () => {
  it('totals, previous period, link counts, top links and breakdowns of the caller only', async () => {
    const links = [];
    for (let i = 0; i < 7; i++) links.push(await mustCreateLink(ctx, alice, { title: `L${i}` }));
    const bobLink = await mustCreateLink(ctx, bob, { alias: 'bob-secret' });

    // clicks in the range (2027-05-26..2027-06-01): link i gets 2(i+1) clicks
    for (let i = 0; i < 7; i++) {
      await clicks(
        alice,
        links[i]!.id,
        times(2 * (i + 1), { at: '2027-05-30T12:00:00', country: 'TH', device: 'mobile' }),
      );
    }
    await clicks(alice, links[0]!.id, [
      { at: '2027-06-01T08:00:00', country: 'US', device: 'desktop' },
    ]);
    // previous period (2027-05-19..2027-05-25) and before it
    await clicks(alice, links[0]!.id, times(4, { at: '2027-05-19T00:30:00' }));
    await clicks(alice, links[0]!.id, times(9, { at: '2027-05-18T23:30:00' }));
    // Bob's clicks never count for Alice
    await clicks(bob, bobLink.id, times(50, { at: '2027-05-30T12:00:00', country: 'BR' }));

    // L6 deleted (top by clicks), L5 disabled
    await ctx.http
      .delete(api(`/links/${links[6]!.id}`))
      .set(bearer(alice.accessToken))
      .expect(204);
    await ctx.http
      .patch(api(`/links/${links[5]!.id}`))
      .set(bearer(alice.accessToken))
      .send({ isActive: false })
      .expect(200);

    const res = await get(alice, '/stats/overview?from=2027-05-26&to=2027-06-01');
    expect(res.status).toBe(200);
    const b = res.body;
    expect(b.totalClicks).toBe(2 * 28 + 1);
    expect(b.previousTotalClicks).toBe(4);
    expect(b.totalLinks).toBe(6);
    expect(b.activeLinks).toBe(5);
    expect(b.series).toHaveLength(7);
    expect(b.series[4]).toEqual({ date: '2027-05-30', clicks: 56 });
    expect(b.series[6]).toEqual({ date: '2027-06-01', clicks: 1 });
    expect(b.topLinks).toEqual([
      { id: links[5]!.id, code: links[5]!.code, title: 'L5', clicks: 12 },
      { id: links[4]!.id, code: links[4]!.code, title: 'L4', clicks: 10 },
      { id: links[3]!.id, code: links[3]!.code, title: 'L3', clicks: 8 },
      { id: links[2]!.id, code: links[2]!.code, title: 'L2', clicks: 6 },
      { id: links[1]!.id, code: links[1]!.code, title: 'L1', clicks: 4 },
    ]);
    expect(b.byCountry).toEqual([
      { key: 'TH', count: 56 },
      { key: 'US', count: 1 },
    ]);
    expect(b.byDevice).toEqual([
      { key: 'mobile', count: 56 },
      { key: 'desktop', count: 1 },
    ]);
    expect(JSON.stringify(b)).not.toMatch(/bob-secret|BR/);

    // SEC-IDOR-07 from Bob's side: only his link and clicks
    const bobView = (await get(bob, '/stats/overview?from=2027-05-26&to=2027-06-01')).body;
    expect(bobView).toMatchObject({
      totalClicks: 50,
      previousTotalClicks: 0,
      totalLinks: 1,
      activeLinks: 1,
    });
    expect(bobView.topLinks).toEqual([
      { id: bobLink.id, code: 'bob-secret', title: '', clicks: 50 },
    ]);
  });

  it('a new account gets zeros and empty lists', async () => {
    const res = await get(alice, '/stats/overview?from=2027-05-31&to=2027-06-01');
    expect(res.body).toEqual({
      totalClicks: 0,
      previousTotalClicks: 0,
      totalLinks: 0,
      activeLinks: 0,
      series: [
        { date: '2027-05-31', clicks: 0 },
        { date: '2027-06-01', clicks: 0 },
      ],
      topLinks: [],
      byCountry: [],
      byDevice: [],
    });
    expectError(
      await get(null, '/stats/overview?from=2027-05-31&to=2027-06-01'),
      401,
      'UNAUTHORIZED',
    );
  });
});

describe('StatsRollupService (nightly job body)', () => {
  it('writes one doc per link and day, idempotent, scoped to the owner', async () => {
    const a = await mustCreateLink(ctx, alice);
    const b = await mustCreateLink(ctx, bob);
    await clicks(alice, a.id, [
      ...times(2, {
        at: '2027-05-31T00:00:00',
        country: 'TH',
        device: 'mobile',
        browser: 'LINE',
        referrer: 'line.me',
      }),
      { at: '2027-05-31T23:59:59', referrer: 'a.b.c' },
      { at: '2027-06-01T00:00:00' }, // next day, not in this rollup
    ]);
    await clicks(bob, b.id, [{ at: '2027-05-31T10:00:00', country: 'US' }]);

    const rollup = ctx.app.get(StatsRollupService);
    const day = parseDay('2027-05-31')!;
    expect(await rollup.rollupDay(day)).toEqual({ links: 2, clicks: 4 });
    expect(await rollup.rollupDay(day)).toEqual({ links: 2, clicks: 4 }); // re-run: same result

    const rows = await ctx.db.collection('linkDailyStats').find({}).sort({ total: -1 }).toArray();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      linkId: new ObjectId(a.id),
      userId: new ObjectId(alice.id),
      date: new Date(day),
      total: 3,
      byCountry: [
        { key: 'TH', count: 2 },
        { key: 'ZZ', count: 1 },
      ],
      byDevice: [
        { key: 'mobile', count: 2 },
        { key: 'other', count: 1 },
      ],
      byBrowser: [
        { key: 'LINE', count: 2 },
        { key: 'Other', count: 1 },
      ],
      byReferrer: [
        { key: 'line.me', count: 2 },
        { key: 'a.b.c', count: 1 },
      ],
    });
    expect(rows[1]).toMatchObject({ userId: new ObjectId(bob.id), total: 1 });
  });

  it('run() recomputes yesterday and the days before it (lookback, default 3)', async () => {
    const a = await mustCreateLink(ctx, alice);
    await clicks(alice, a.id, [
      { at: '2027-05-28T10:00:00' }, // 4 days ago: outside the lookback
      { at: '2027-05-29T10:00:00' },
      { at: '2027-05-31T10:00:00' },
      { at: '2027-06-01T10:00:00' }, // today: never rolled up
    ]);
    const r = await ctx.app.get(StatsRollupService).run(NOW);
    expect(r).toEqual({ days: ['2027-05-29', '2027-05-30', '2027-05-31'], links: 2, clicks: 2 });
    const dates = (await ctx.db.collection('linkDailyStats').find({}).toArray()).map((d) => d.date);
    expect(dates.map((d: Date) => d.toISOString()).sort()).toEqual([
      '2027-05-28T17:00:00.000Z',
      '2027-05-30T17:00:00.000Z',
    ]);
  });
});
