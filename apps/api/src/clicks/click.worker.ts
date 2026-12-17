import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Job, UnrecoverableError } from 'bullmq';
import { AnyBulkWriteOperation, Model, Types } from 'mongoose';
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

interface Pending {
  data: ClickJobData;
  resolve: () => void;
  reject: (err: Error) => void;
}

/**
 * Consumes the `clicks` queue and writes in batches (PLAN §5):
 * one `insertMany` into the `clicks` time series + one `bulkWrite` of `$inc clickCount` per link.
 *
 * Each BullMQ job waits until its batch is written, so a failed write is retried by BullMQ
 * (attempts/backoff from the producer) and nothing is acknowledged before it is stored.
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
    batchSize: Number(process.env.CLICK_BATCH_SIZE ?? 100),
    flushMs: Number(process.env.CLICK_FLUSH_MS ?? 250),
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
    return new Promise<void>((resolve, reject) => {
      this.buffer.push({ data: d, resolve, reject });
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
    try {
      await this.write(batch.map((p) => p.data));
      batch.forEach((p) => p.resolve());
    } catch (err) {
      this.log.warn(`batch of ${batch.length} clicks failed: ${(err as Error).message}`);
      batch.forEach((p) => p.reject(err as Error));
    }
  }

  private async write(items: ClickJobData[]) {
    await this.clickModel.insertMany(
      items.map((d) => ({
        timestamp: new Date(d.ts),
        meta: { linkId: new Types.ObjectId(d.linkId), userId: new Types.ObjectId(d.userId) },
        ipHash: d.ipHash,
        country: d.country,
        device: d.device,
        browser: d.browser,
        referrer: d.referrer,
      })),
      { ordered: false, throwOnValidationError: true },
    );

    const perLink = new Map<string, number>();
    for (const d of items) perLink.set(d.linkId, (perLink.get(d.linkId) ?? 0) + 1);
    const ops: AnyBulkWriteOperation<Link>[] = [...perLink].map(([id, n]) => ({
      updateOne: {
        filter: { _id: new Types.ObjectId(id) },
        update: { $inc: { clickCount: n } },
      },
    }));
    await this.linkModel.bulkWrite(ops, { ordered: false });
  }
}
