import { INestApplication } from '@nestjs/common';
import { Types } from 'mongoose';
import { startTestDb, TestDb } from './helpers';
import { bootRedirectApp, startTestRedis, waitFor } from './redirect-helpers';
import { systemScope } from '../src/database/owner-scope.plugin';
import {
  STATS_ROLLUP_DEFAULT_CRON,
  STATS_ROLLUP_JOB,
  StatsRollupJob,
} from '../src/jobs/stats-rollup.job';
import { SAFETY_RECHECK_JOB, SafetyRecheckJob } from '../src/jobs/safety-recheck.job';
import { DAY_MS, startOfDay } from '../src/stats/bangkok-day';

let db: TestDb;
let redisSrv: Awaited<ReturnType<typeof startTestRedis>>;
let app: INestApplication;

beforeAll(async () => {
  [db, redisSrv] = await Promise.all([startTestDb('shortlink_rollup_job_test'), startTestRedis()]);
  // Every second, so the test sees a scheduled run.
  app = await bootRedirectApp({
    mongoUri: db.uri,
    redisUrl: redisSrv.url,
    STATS_ROLLUP_CRON: '* * * * * *',
  });
  await app.get(StatsRollupJob).waitUntilReady();
  await app.get(SafetyRecheckJob).waitUntilReady();
});
afterAll(async () => {
  await app?.close();
  await Promise.all([db?.stop(), redisSrv?.stop()]);
});

describe('stats rollup job (BullMQ job scheduler)', () => {
  it('stores one scheduler with the cron pattern in Asia/Bangkok, on its own queue', async () => {
    const q = app.get(StatsRollupJob).rawQueue!;
    expect(q.name).toBe('stats');
    const schedulers = await q.getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({
      key: STATS_ROLLUP_JOB,
      pattern: '* * * * * *',
      tz: 'Asia/Bangkok',
    });
    // the maintenance queue keeps only its own job
    const maint = await app.get(SafetyRecheckJob).rawQueue!.getJobSchedulers();
    expect(maint.map((s) => s.key)).toEqual([SAFETY_RECHECK_JOB]);
  });

  it('default schedule is 00:15 every night', () => {
    const prev = process.env.STATS_ROLLUP_CRON;
    delete process.env.STATS_ROLLUP_CRON;
    try {
      expect(new StatsRollupJob({} as never).cron).toBe('15 0 * * *');
      expect(STATS_ROLLUP_DEFAULT_CRON).toBe('15 0 * * *');
    } finally {
      process.env.STATS_ROLLUP_CRON = prev;
    }
  });

  it('a scheduled run rolls yesterday up into linkDailyStats', async () => {
    const yesterday = startOfDay(Date.now()) - DAY_MS;
    const linkId = new Types.ObjectId();
    const userId = new Types.ObjectId();
    await db.m.Click.insertMany(
      [1, 2, 3].map((h) => ({
        timestamp: new Date(yesterday + h * 3_600_000),
        meta: { linkId, userId },
        country: 'TH',
      })),
    );
    const row = await waitFor(
      () => systemScope(db.m.LinkDailyStat.findOne({ linkId })).lean(),
      (r) => r !== null,
      10_000,
    );
    expect(row).toMatchObject({
      userId,
      date: new Date(yesterday),
      total: 3,
      byCountry: [{ key: 'TH', count: 3 }],
    });
  });
});
