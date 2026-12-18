import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { AnyBulkWriteOperation, Model, Types } from 'mongoose';
import { envInt } from '../config/env-number';
import { STATS_RAW_DAYS } from '../database/constants';
import { systemScope } from '../database/owner-scope.plugin';
import { Breakdown, LinkDailyStat } from '../database/schemas/link-daily-stat.schema';
import { Click } from '../database/schemas/click.schema';
import { DAY_MS, dayKey, startOfDay } from './bangkok-day';
import { BREAKDOWNS, BreakdownName } from './stats.service';

const FIELD: Record<BreakdownName, [string, string]> = {
  byCountry: ['country', 'ZZ'],
  byDevice: ['device', 'other'],
  byBrowser: ['browser', 'Other'],
  byReferrer: ['referrer', 'direct'],
};
const WRITE_CHUNK = 500;

type Row = { _id: { l: Types.ObjectId; u?: Types.ObjectId; k?: string }; n: number };

interface DayDoc {
  linkId: Types.ObjectId;
  userId: Types.ObjectId;
  total: number;
  breakdowns: Record<BreakdownName, Map<string, number>>;
}

export interface RollupResult {
  days: string[];
  links: number;
  clicks: number;
}

/**
 * Rolls raw `clicks` of one Asia/Bangkok day up into `linkDailyStats` (one doc per link and day).
 * Idempotent: each run recomputes the day from raw clicks and replaces the doc, so re-running a
 * day (catch-up after downtime, late clicks from the queue) never double counts.
 * Cross-user by nature, hence systemScope().
 */
@Injectable()
export class StatsRollupService {
  /** Days before today recomputed on each run (yesterday included). */
  readonly lookbackDays = envInt('STATS_ROLLUP_LOOKBACK_DAYS', 3, {
    min: 1,
    // Never recompute a day whose raw clicks the TTL may have started deleting.
    max: STATS_RAW_DAYS - 1,
  });

  constructor(
    @InjectModel(Click.name) private readonly clicks: Model<Click>,
    @InjectModel(LinkDailyStat.name) private readonly daily: Model<LinkDailyStat>,
  ) {}

  /** Yesterday and the lookbackDays - 1 days before it. */
  async run(nowMs = Date.now()): Promise<RollupResult> {
    const today = startOfDay(nowMs);
    const out: RollupResult = { days: [], links: 0, clicks: 0 };
    for (let i = this.lookbackDays; i >= 1; i--) {
      const r = await this.rollupDay(today - i * DAY_MS);
      out.days.push(dayKey(today - i * DAY_MS));
      out.links += r.links;
      out.clicks += r.clicks;
    }
    return out;
  }

  /** `dayStartMs` must be the start of a Bangkok day. */
  async rollupDay(dayStartMs: number): Promise<{ links: number; clicks: number }> {
    const date = new Date(dayStartMs);
    const match = { $match: { timestamp: { $gte: date, $lt: new Date(dayStartMs + DAY_MS) } } };
    const agg = (group: Record<string, unknown>) =>
      systemScope(this.clicks.aggregate<Row>([match, { $group: { _id: group, n: { $sum: 1 } } }]))
        .allowDiskUse(true)
        .exec();

    const [totals, ...parts] = await Promise.all([
      agg({ l: '$meta.linkId', u: '$meta.userId' }),
      ...BREAKDOWNS.map((name) => {
        const [field, fallback] = FIELD[name];
        return agg({ l: '$meta.linkId', k: { $ifNull: [`$${field}`, fallback] } });
      }),
    ]);

    const docs = new Map<string, DayDoc>();
    for (const r of totals) {
      const doc = docs.get(String(r._id.l));
      if (doc) doc.total += r.n;
      else
        docs.set(String(r._id.l), {
          linkId: r._id.l,
          userId: r._id.u!,
          total: r.n,
          breakdowns: {
            byCountry: new Map(),
            byDevice: new Map(),
            byBrowser: new Map(),
            byReferrer: new Map(),
          },
        });
    }
    BREAKDOWNS.forEach((name, i) => {
      for (const r of parts[i]!) {
        const m = docs.get(String(r._id.l))?.breakdowns[name];
        if (m) m.set(String(r._id.k), (m.get(String(r._id.k)) ?? 0) + r.n);
      }
    });

    const ops: AnyBulkWriteOperation<LinkDailyStat>[] = [...docs.values()].map((d) => ({
      updateOne: {
        filter: { linkId: d.linkId, date },
        update: {
          $set: {
            userId: d.userId,
            total: d.total,
            byCountry: sorted(d.breakdowns.byCountry),
            byDevice: sorted(d.breakdowns.byDevice),
            byBrowser: sorted(d.breakdowns.byBrowser),
            byReferrer: sorted(d.breakdowns.byReferrer),
          },
        },
        upsert: true,
      },
    }));
    for (let i = 0; i < ops.length; i += WRITE_CHUNK) {
      await this.daily.bulkWrite(ops.slice(i, i + WRITE_CHUNK), { ordered: false });
    }
    let clicks = 0;
    for (const d of docs.values()) clicks += d.total;
    return { links: docs.size, clicks };
  }
}

function sorted(m: Map<string, number>): Breakdown[] {
  return [...m]
    .sort(([ka, a], [kb, b]) => b - a || (ka < kb ? -1 : ka > kb ? 1 : 0))
    .map(([key, count]) => ({ key: key.slice(0, 255), count }));
}
