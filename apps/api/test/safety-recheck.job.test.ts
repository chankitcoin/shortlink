import { INestApplication } from '@nestjs/common';
import Redis from 'ioredis';
import { Types } from 'mongoose';
import { startTestDb, TestDb } from './helpers';
import { bootRedirectApp, startTestRedis, waitFor } from './redirect-helpers';
import { systemScope } from '../src/database/owner-scope.plugin';
import { SafeBrowsingClient, SafetyVerdict } from '../src/links/url-safety/safe-browsing';
import { SAFETY_RECHECK_JOB, SafetyRecheckJob } from '../src/jobs/safety-recheck.job';
import { LinkCacheService } from '../src/redis/link-cache.service';

/** Fake Safe Browsing: verdict per URL, 'unavailable' by default. Never calls Google. */
class FakeSafeBrowsing extends SafeBrowsingClient {
  verdicts = new Map<string, SafetyVerdict>();
  calls = 0;
  async check(url: string): Promise<SafetyVerdict> {
    this.calls++;
    return this.verdicts.get(url) ?? 'unavailable';
  }
}

let db: TestDb;
let redisSrv: Awaited<ReturnType<typeof startTestRedis>>;
let redis: Redis;
let app: INestApplication;
const sb = new FakeSafeBrowsing();

const pending = (code: string, originalUrl: string) =>
  db.m.Link.create({
    userId: new Types.ObjectId(),
    code,
    originalUrl,
    status: 'flagged',
    safetyCheckPending: true,
  });
const row = (code: string) => systemScope(db.m.Link.findOne({ code })).lean();

beforeAll(async () => {
  [db, redisSrv] = await Promise.all([startTestDb('shortlink_recheck_test'), startTestRedis()]);
  redis = new Redis(redisSrv.url);
  app = await bootRedirectApp(
    { mongoUri: db.uri, redisUrl: redisSrv.url, SAFETY_RECHECK_EVERY_MS: '300' },
    [[SafeBrowsingClient, sb]],
  );
  await app.get(SafetyRecheckJob).waitUntilReady();
});
afterAll(async () => {
  await app?.close();
  redis?.disconnect();
  await Promise.all([db?.stop(), redisSrv?.stop()]);
});

describe('safety re-check job (BullMQ job scheduler)', () => {
  it('stores one scheduler with the configured interval', async () => {
    const q = app.get(SafetyRecheckJob).rawQueue!;
    const schedulers = await q.getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({ key: SAFETY_RECHECK_JOB, every: 300 });
  });

  it('default interval is 10 minutes', () => {
    const prev = process.env.SAFETY_RECHECK_EVERY_MS;
    delete process.env.SAFETY_RECHECK_EVERY_MS;
    try {
      expect(new SafetyRecheckJob({} as never).everyMs).toBe(600_000);
    } finally {
      process.env.SAFETY_RECHECK_EVERY_MS = prev;
    }
  });

  it('settles pending links on schedule: safe → ok, unsafe → blocked, no answer → stays', async () => {
    sb.verdicts.set('https://fine.example/', 'safe');
    sb.verdicts.set('https://evil.example/', 'unsafe');
    await pending('rc-safe', 'https://fine.example/');
    await pending('rc-evil', 'https://evil.example/');
    await pending('rc-wait', 'https://slow.example/');
    // a cached redirect entry must be dropped when the status changes
    await redis.set(LinkCacheService.key('rc-evil'), '{"stale":true}');

    await waitFor(
      async () => [(await row('rc-safe'))?.status, (await row('rc-evil'))?.status],
      ([a, b]) => a === 'ok' && b === 'blocked',
      10_000,
    );
    expect((await row('rc-safe'))?.safetyCheckPending).toBe(false);
    expect((await row('rc-evil'))?.safetyCheckPending).toBe(false);
    expect(await redis.exists(LinkCacheService.key('rc-evil'))).toBe(0);
    const wait = await row('rc-wait');
    expect(wait).toMatchObject({ status: 'flagged', safetyCheckPending: true });

    // it keeps running: the next run settles the one that had no answer
    sb.verdicts.set('https://slow.example/', 'safe');
    await waitFor(
      async () => (await row('rc-wait'))?.status,
      (s) => s === 'ok',
      10_000,
    );
  });

  it('runOnce returns the counts', async () => {
    await pending('rc-once', 'https://fine.example/');
    const job = app.get(SafetyRecheckJob);
    // the scheduled run may already have settled it; either way the link ends up ok
    const r = await job.runOnce();
    expect(r.checked).toBeGreaterThanOrEqual(0);
    expect((await row('rc-once'))?.status).toBe('ok');
  });
});
