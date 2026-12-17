import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { STATS_TIMEZONE } from '../database/constants';
import { RollupResult, StatsRollupService } from '../stats/stats-rollup.service';
import { LazyWorker, workersEnabled } from './lazy-worker';

/** Own queue, so the maintenance worker never picks up (and silently completes) this job. */
export const STATS_QUEUE = 'stats';
export const STATS_ROLLUP_JOB = 'stats-daily-rollup';
/** 00:15 every night, Asia/Bangkok (ARCHITECTURE §3). */
export const STATS_ROLLUP_DEFAULT_CRON = '15 0 * * *';

/**
 * Nightly rollup of raw clicks into linkDailyStats, on a BullMQ job scheduler with a cron pattern
 * in Asia/Bangkok. Fixed scheduler id: every API replica upserts the same schedule and each run
 * is processed once. Each run recomputes the last few days (see StatsRollupService), so a missed
 * night is caught up by the next one.
 */
@Injectable()
export class StatsRollupJob implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(StatsRollupJob.name);
  private worker?: LazyWorker<void>;
  private queue?: Queue;
  /** Cron pattern; 'off' disables the schedule (the service still works). */
  readonly cron = process.env.STATS_ROLLUP_CRON ?? STATS_ROLLUP_DEFAULT_CRON;

  constructor(private readonly rollup: StatsRollupService) {}

  onModuleInit() {
    if (!workersEnabled() || this.cron === 'off') return;
    this.worker = new LazyWorker<void>(
      STATS_QUEUE,
      async (job) => {
        if (job.name !== STATS_ROLLUP_JOB) return undefined;
        await this.runOnce();
      },
      { concurrency: 1 },
      this.log,
    );
    this.worker.start((conn) => this.schedule(conn));
  }

  async runOnce(nowMs = Date.now()): Promise<RollupResult> {
    const r = await this.rollup.run(nowMs);
    this.log.log(`Stats rollup ${r.days.join(', ')}: ${r.links} link-days, ${r.clicks} clicks`);
    return r;
  }

  private async schedule(conn: Redis) {
    this.queue = new Queue(STATS_QUEUE, { connection: conn });
    await this.queue.upsertJobScheduler(
      STATS_ROLLUP_JOB,
      { pattern: this.cron, tz: STATS_TIMEZONE },
      { name: STATS_ROLLUP_JOB, opts: { removeOnComplete: 30, removeOnFail: 30 } },
    );
  }

  /** For tests: resolves once the worker runs and the schedule is stored. */
  async waitUntilReady() {
    await this.worker?.waitUntilReady();
  }

  get rawQueue(): Queue | undefined {
    return this.queue;
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close().catch(() => undefined);
  }
}
