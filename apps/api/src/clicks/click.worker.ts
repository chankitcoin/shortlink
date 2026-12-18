import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Job, UnrecoverableError } from 'bullmq';
import { AnyBulkWriteOperation, HydratedDocument, Model, Types } from 'mongoose';
import { envInt } from '../config/env-number';
import { Click } from '../database/schemas/click.schema';
import { Link } from '../database/schemas/link.schema';
import { LazyWorker, workersEnabled } from '../jobs/lazy-worker';
import { CLICKS_QUEUE, ClickJobData } from './clicks.queue';

const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

export interface ClickWorkerOptions {
  /** Flush when this many clicks are buffered. */
  batchSize: number;
  /** ...or this many ms after the first buffered click. */
  flushMs: number;
}

/** Attempts for the `$inc clickCount` half of a batch, and the wait between them. */
const COUNT_ATTEMPTS = 3;
const COUNT_RETRY_MS = 100;

interface Pending {
  doc: HydratedDocument<Click>;
  resolve: () => void;
  reject: (err: Error) => void;
}

/**
 * Consumes the `clicks` queue and writes in batches (PLAN §5):
 * one `insertMany` into the `clicks` time series + one `bulkWrite` of `$inc clickCount` per link.
 *
 * Each BullMQ job waits until its batch is written, so a failed write is retried by BullMQ
 * (attempts/backoff from the producer) and nothing is acknowledged before it is stored.
 * A click is rejected only when its own insert failed: `clicks` is a time series without unique
 * indexes, so retrying a stored click would count it twice in the statistics.
 * Cross-user by nature: writes go straight to the models (insertMany / bulkWrite are not
 * owner-scoped queries), the documents carry their own `meta.userId`.
 */
@Injectable()
export class ClickWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(ClickWorker.name);
  private worker?: LazyWorker<ClickJobData>;
  private buffer: Pending[] = [];
  private timer: NodeJS.Timeout | null = null;
  readonly opts: ClickWorkerOptions = {
    batchSize: envInt('CLICK_BATCH_SIZE', 100, { min: 1, max: 5000 }),
    // Below the shutdown grace of LazyWorker, so clicks taken just before a stop are written.
    flushMs: envInt('CLICK_FLUSH_MS', 250, { min: 1, max: 1500 }),
  };

  constructor(
    @InjectModel(Click.name) private readonly clickModel: Model<Click>,
    @InjectModel(Link.name) private readonly linkModel: Model<Link>,
  ) {}

  onModuleInit() {
    if (!workersEnabled()) return;
    this.worker = new LazyWorker<ClickJobData>(
      CLICKS_QUEUE,
      (job) => this.process(job),
      // Must be ≥ batchSize, otherwise a batch can never fill up.
      { concurrency: this.opts.batchSize * 2 },
      this.log,
    );
    this.worker.start();
  }

  async onModuleDestroy() {
    await this.flush();
    await this.worker?.close();
  }

  /** Exposed for tests: wait until the worker is connected. */
  async waitUntilReady() {
    await this.worker?.waitUntilReady();
  }

  process(job: Pick<Job<ClickJobData>, 'data'>): Promise<void> {
    const d = job.data;
    if (!d || !OBJECT_ID_HEX.test(d.linkId) || !OBJECT_ID_HEX.test(d.userId)) {
      return Promise.reject(new UnrecoverableError('invalid click job'));
    }
    const doc = new this.clickModel({
      timestamp: new Date(d.ts),
      meta: { linkId: new Types.ObjectId(d.linkId), userId: new Types.ObjectId(d.userId) },
      ipHash: d.ipHash,
      country: d.country,
      device: d.device,
      browser: d.browser,
      referrer: d.referrer,
    });
    // Checked one by one, so a bad job cannot fail the whole batch. It will never become valid.
    const invalid = doc.validateSync();
    if (invalid) return Promise.reject(new UnrecoverableError('invalid click job'));
    return new Promise<void>((resolve, reject) => {
      this.buffer.push({ doc, resolve, reject });
      if (this.buffer.length >= this.opts.batchSize) void this.flush();
      else this.timer ??= setTimeout(() => void this.flush(), this.opts.flushMs);
    });
  }

  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const batch = this.buffer;
    this.buffer = [];
    if (batch.length === 0) return;

    let stored = batch;
    try {
      await this.clickModel.insertMany(
        batch.map((p) => p.doc),
        { ordered: false },
      );
    } catch (err) {
      const failed = failedIndexes(err);
      this.log.warn(
        `${failed?.size ?? batch.length} of ${batch.length} clicks failed: ${(err as Error).message}`,
      );
      batch.forEach((p, i) => {
        if (!failed || failed.has(i)) p.reject(err as Error);
      });
      stored = failed ? batch.filter((_, i) => !failed.has(i)) : [];
    }
    if (stored.length === 0) return;
    await this.countClicks(stored.map((p) => p.doc));
    stored.forEach((p) => p.resolve());
  }

  /** Never throws: the clicks are stored already, so the jobs must not run again. */
  private async countClicks(docs: HydratedDocument<Click>[]): Promise<void> {
    const perLink = new Map<string, number>();
    for (const d of docs) {
      const id = String(d.meta.linkId);
      perLink.set(id, (perLink.get(id) ?? 0) + 1);
    }
    let ops: AnyBulkWriteOperation<Link>[] = [...perLink].map(([id, n]) => ({
      updateOne: {
        filter: { _id: new Types.ObjectId(id) },
        update: { $inc: { clickCount: n } },
      },
    }));
    for (let attempt = 1; ; attempt++) {
      try {
        await this.linkModel.bulkWrite(ops, { ordered: false });
        return;
      } catch (err) {
        const failed = failedIndexes(err);
        if (failed) ops = ops.filter((_, i) => failed.has(i));
        if (attempt >= COUNT_ATTEMPTS) {
          this.log.error(
            `clickCount of ${ops.length} link(s) is too low, clicks are stored: ${(err as Error).message}`,
          );
          return;
        }
        await new Promise((r) => setTimeout(r, COUNT_RETRY_MS * attempt));
      }
    }
  }
}

/** Positions of the operations a bulk write refused; null when the whole write failed. */
function failedIndexes(err: unknown): Set<number> | null {
  const raw = (err as { writeErrors?: unknown }).writeErrors;
  const list = (Array.isArray(raw) ? raw : raw ? [raw] : []) as { index?: number }[];
  if (list.length === 0 || list.some((e) => typeof e.index !== 'number')) return null;
  return new Set(list.map((e) => e.index as number));
}
