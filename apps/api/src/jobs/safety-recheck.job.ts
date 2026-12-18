import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { envInt } from '../config/env-number';
import { LinkSafetyRecheckService } from '../links/link-safety-recheck.service';
import { LazyWorker, workersEnabled } from './lazy-worker';

export const MAINTENANCE_QUEUE = 'maintenance';
export const SAFETY_RECHECK_JOB = 'safety-recheck';

export type SafetyRecheckResult = Awaited<ReturnType<LinkSafetyRecheckService['run']>>;

/**
 * Runs `LinkSafetyRecheckService.run()` on a BullMQ job scheduler (default every 10 min),
 * in the same in-process worker setup as the click worker (ARCHITECTURE §6).
 *
 * The scheduler id is fixed, so every API replica upserts the same schedule and each run is
 * one job, processed by exactly one worker. Concurrency 1: runs never overlap in a process.
 */
@Injectable()
export class SafetyRecheckJob implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(SafetyRecheckJob.name);
  private worker?: LazyWorker<void>;
  private queue?: Queue;
  readonly everyMs = envInt('SAFETY_RECHECK_EVERY_MS', 10 * 60_000, {
    min: 0, // 0 = off
    max: 86_400_000,
  });
  readonly batchSize = envInt('SAFETY_RECHECK_BATCH', 100, { min: 1, max: 10_000 });

  constructor(private readonly recheck: LinkSafetyRecheckService) {}

  onModuleInit() {
    if (!workersEnabled() || !(this.everyMs > 0)) return;
    this.worker = new LazyWorker<void>(
      MAINTENANCE_QUEUE,
      async (job) => {
        if (job.name !== SAFETY_RECHECK_JOB) return undefined;
        return this.runOnce();
      },
      { concurrency: 1 },
      this.log,
    );
    this.worker.start((conn) => this.schedule(conn));
  }

  /** One pass; also what the scheduled job calls. */
  async runOnce(): Promise<SafetyRecheckResult> {
    const r = await this.recheck.run(this.batchSize);
    if (r.checked)
      this.log.log(`Safety re-check: ${r.checked} checked, ${r.ok} ok, ${r.blocked} blocked`);
    return r;
  }

  private async schedule(conn: Redis) {
    this.queue = new Queue(MAINTENANCE_QUEUE, { connection: conn });
    await this.queue.upsertJobScheduler(
      SAFETY_RECHECK_JOB,
      { every: this.everyMs },
      { name: SAFETY_RECHECK_JOB, opts: { removeOnComplete: 50, removeOnFail: 50 } },
    );
  }

  /** Exposed for tests: resolves once the worker runs and the schedule is stored. */
  async waitUntilReady() {
    await this.worker?.waitUntilReady();
  }

  /** For tests and ops. */
  get rawQueue(): Queue | undefined {
    return this.queue;
  }

  async onModuleDestroy() {
    await this.worker?.close();
    // Shares the worker's connection, so close() does not wait on Redis.
    await this.queue?.close().catch(() => undefined);
  }
}
