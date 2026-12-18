import { Logger } from '@nestjs/common';
import { Processor, Worker, WorkerOptions } from 'bullmq';
import { Redis } from 'ioredis';
import { assertProjectRedisUri } from '../database/safe-uri';
import { reportError } from '../observability/error-reporting';

/** How long shutdown waits for a worker to finish its jobs and close cleanly. */
export const WORKER_SHUTDOWN_GRACE_MS = 2000;

/** In-process workers run unless `WORKER=off` (e.g. API-only replicas, some tests). */
export function workersEnabled(): boolean {
  return process.env.WORKER !== 'off';
}

/**
 * A BullMQ Worker that is created only once Redis answers, and whose shutdown is bounded.
 *
 * Why: `new Worker()` against a dead Redis keeps retrying, and `worker.close()` then waits for
 * Redis forever, so an API started (or stopped) during a Redis outage would hang (§9.8).
 */
export class LazyWorker<T> {
  private conn?: Redis;
  /** Copies of `conn` made by BullMQ: the worker's own client for blocking reads. */
  private readonly copies: Redis[] = [];
  private worker?: Worker<T>;
  private ready?: Promise<void>;
  private lastWarn = 0;

  constructor(
    private readonly queueName: string,
    private readonly processor: Processor<T>,
    private readonly opts: Omit<WorkerOptions, 'connection'>,
    private readonly log: Logger,
  ) {}

  /** `onReady` runs once after the worker is created, with its connection (e.g. to schedule jobs). */
  start(onReady?: (conn: Redis) => Promise<void>, url = process.env.REDIS_URL): void {
    if (!url) throw new Error('REDIS_URL is not set');
    assertProjectRedisUri(url);
    // Workers use blocking commands that must wait for Redis, not fail fast.
    const conn = new Redis(url, {
      maxRetriesPerRequest: null,
      connectTimeout: 2000,
      retryStrategy: (times) => Math.min(times * 200, 2000),
    });
    this.conn = conn;
    const duplicate = conn.duplicate.bind(conn);
    conn.duplicate = (override) => {
      const copy = duplicate(override);
      this.copies.push(copy);
      return copy;
    };
    conn.on('error', (err: Error) => this.warn(`redis error: ${err.message}`));
    this.ready = new Promise<void>((resolve) => {
      conn.once('ready', () => {
        const worker = new Worker<T>(this.queueName, this.processor, {
          ...this.opts,
          connection: conn,
        });
        worker.on('error', (err) => this.warn(`worker error: ${err.message}`));
        worker.on('failed', (job, err) => {
          this.log.warn(
            `job ${job?.name}#${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`,
          );
          reportError(err, { area: this.queueName });
        });
        this.worker = worker;
        if (!onReady) return resolve();
        onReady(conn).then(resolve, (err: Error) => {
          this.log.warn(`${this.queueName} setup failed: ${err.message}`);
          resolve();
        });
      });
    });
  }

  /** Resolves once the worker exists and is connected. Never resolves while Redis is down. */
  async waitUntilReady(): Promise<void> {
    if (!this.ready) return;
    await this.ready;
    await this.worker?.waitUntilReady();
  }

  get instance(): Worker<T> | undefined {
    return this.worker;
  }

  async close(graceMs = WORKER_SHUTDOWN_GRACE_MS): Promise<void> {
    const worker = this.worker;
    // BullMQ may be waiting to reconnect its blocking client after an outage. It does not check
    // for a close there and calls connect() on the closed client, which then retries forever
    // and keeps the process alive. A closing worker fetches no more jobs, so it needs no retry.
    for (const copy of this.copies) {
      copy.connect = () => Promise.reject(new Error(`${this.queueName} worker is closed`));
    }
    if (worker) {
      // Redis down: do not wait for in-flight fetches; they can never finish.
      const force = this.conn?.status !== 'ready';
      const closed = await Promise.race([
        worker.close(force).then(
          () => true,
          () => true,
        ),
        new Promise<false>((r) => setTimeout(() => r(false), graceMs).unref()),
      ]);
      if (!closed) {
        this.log.warn(`${this.queueName} worker did not close in time (Redis down?)`);
        await worker.disconnect().catch(() => undefined);
      }
    }
    this.conn?.disconnect();
    for (const copy of this.copies) copy.disconnect();
  }

  private warn(msg: string) {
    const now = Date.now();
    if (now - this.lastWarn < 10_000) return;
    this.lastWarn = now;
    this.log.warn(msg);
  }
}
