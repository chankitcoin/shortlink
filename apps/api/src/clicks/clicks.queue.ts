import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { envInt } from '../config/env-number';
import type { DeviceType } from '../database/schemas/click.schema';

export const CLICKS_QUEUE = 'clicks';
export const CLICK_JOB = 'click';

/** Job payload. Already anonymised in the redirect handler: no raw IP, referrer is a host. */
export interface ClickJobData {
  linkId: string;
  userId: string;
  ts: number; // epoch ms
  ipHash: string;
  country: string;
  device: DeviceType;
  browser: string;
  referrer: string;
}

/**
 * Own ioredis client for the producer: fail fast so a redirect never waits on a dead Redis.
 * (BullMQ's `skipWaitingForReady` cannot be used with enableOfflineQueue=false: its version
 * check then fails once and leaves the queue broken, so readiness is checked in `enqueue`.)
 */
export function producerConnection(url = process.env.REDIS_URL): Redis {
  if (!url) throw new Error('REDIS_URL is not set');
  return new Redis(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    commandTimeout: envInt('REDIS_COMMAND_TIMEOUT_MS', 500, { min: 1, max: 10_000 }),
    connectTimeout: 2000,
    retryStrategy: (times) => Math.min(times * 200, 2000),
  });
}

/**
 * Fire-and-forget producer (ARCHITECTURE §3, §9.8).
 * `enqueue` never throws and the redirect does not await it: when Redis is down the click is
 * dropped with a warning (rate-limited in the log so an outage does not flood it).
 */
@Injectable()
export class ClicksQueue implements OnApplicationShutdown {
  private readonly log = new Logger(ClicksQueue.name);
  private readonly queue: Queue;
  private readonly conn: Redis;
  private dropped = 0;
  private lastWarn = 0;

  constructor() {
    this.conn = producerConnection();
    this.conn.on('error', (err) => this.warn(`redis error: ${err.message}`));
    this.queue = new Queue(CLICKS_QUEUE, {
      connection: this.conn,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
        removeOnFail: 1000,
      },
    });
    this.queue.on('error', (err) => this.warn(`queue error: ${err.message}`));
  }

  enqueue(data: ClickJobData): void {
    if (this.conn.status !== 'ready') {
      // Not connected: drop now instead of piling up promises that wait for Redis.
      this.dropped++;
      this.warn(`click dropped (redis ${this.conn.status})`);
      return;
    }
    this.queue.add(CLICK_JOB, data).catch((err: Error) => {
      this.dropped++;
      this.warn(`click dropped (redis unavailable): ${err.message}`);
    });
  }

  /** Clicks not recorded since start because the queue was unreachable. */
  get droppedCount(): number {
    return this.dropped;
  }

  /** For tests and the health check. */
  get raw(): Queue {
    return this.queue;
  }

  private warn(msg: string) {
    const now = Date.now();
    if (now - this.lastWarn < 10_000) return;
    this.lastWarn = now;
    this.log.warn(`${msg} (dropped so far: ${this.dropped})`);
  }

  async onApplicationShutdown() {
    await Promise.race([
      this.queue.close().catch(() => undefined),
      new Promise((r) => setTimeout(r, 2000).unref()),
    ]);
    this.conn.disconnect();
  }
}
