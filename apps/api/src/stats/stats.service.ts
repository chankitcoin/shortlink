import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { PipelineStage, Types } from 'mongoose';
import {
  LinkStats,
  STATS_BREAKDOWN_LIMIT,
  STATS_MAX_RANGE_DAYS,
  STATS_TOP_LINKS,
  StatsBreakdownItem,
  StatsOverview,
  StatsSeriesPoint,
} from '@shortlink/shared';
import { ApiError } from '../common/api-error';
import { envInt } from '../config/env-number';
import { STATS_RAW_DAYS, STATS_TIMEZONE } from '../database/constants';
import { trusted } from '../database/mongoose.config';
import { OwnerId } from '../database/owned.repository';
import { ClicksRepository } from '../database/repositories/clicks.repository';
import { LinkDailyStatsRepository } from '../database/repositories/link-daily-stats.repository';
import { LinkRow, LinksRepository } from '../database/repositories/links.repository';
import { withTimeout } from '../redirect/timeout';
import { REDIS } from '../redis/redis.tokens';
import { DAY_MS, dayKey, daysBetween, parseDay, startOfDay } from './bangkok-day';

export const BREAKDOWNS = ['byCountry', 'byDevice', 'byBrowser', 'byReferrer'] as const;
export type BreakdownName = (typeof BREAKDOWNS)[number];

/** Raw click field and the key used when it is missing, per breakdown. */
const RAW_FIELD: Record<BreakdownName, [field: string, fallback: string]> = {
  byCountry: ['country', 'ZZ'],
  byDevice: ['device', 'other'],
  byBrowser: ['browser', 'Other'],
  byReferrer: ['referrer', 'direct'],
};

/** How one collection is read: raw `clicks` or the `linkDailyStats` rollup. */
interface Source {
  timeField: string;
  day: unknown;
  count: unknown;
  link: string;
  breakdown(name: BreakdownName): PipelineStage.FacetPipelineStage[];
}

const RAW: Source = {
  timeField: 'timestamp',
  day: { $dateTrunc: { date: '$timestamp', unit: 'day', timezone: STATS_TIMEZONE } },
  count: 1,
  link: '$meta.linkId',
  breakdown: (name) => {
    const [field, fallback] = RAW_FIELD[name];
    return [{ $group: { _id: { $ifNull: [`$${field}`, fallback] }, n: { $sum: 1 } } }];
  },
};

const ROLLUP: Source = {
  timeField: 'date',
  day: '$date',
  count: '$total',
  link: '$linkId',
  breakdown: (name) => [
    { $unwind: `$${name}` },
    { $group: { _id: `$${name}.key`, n: { $sum: `$${name}.count` } } },
  ],
};

type Row = { _id: unknown; n: number };
type Facets = Partial<Record<'series' | 'byLink' | BreakdownName, Row[]>>;

/** Sums from both sources, keyed by day / link id / breakdown key. */
class Totals {
  readonly series = new Map<string, number>();
  readonly byLink = new Map<string, number>();
  readonly breakdowns = new Map<BreakdownName, Map<string, number>>();

  add(f: Facets) {
    for (const r of f.series ?? []) bump(this.series, dayKey((r._id as Date).getTime()), r.n);
    for (const r of f.byLink ?? []) bump(this.byLink, String(r._id), r.n);
    for (const name of BREAKDOWNS) {
      const rows = f[name];
      if (!rows) continue;
      const m = this.breakdowns.get(name) ?? new Map<string, number>();
      for (const r of rows) bump(m, String(r._id), r.n);
      this.breakdowns.set(name, m);
    }
  }

  breakdown(name: BreakdownName): StatsBreakdownItem[] {
    return [...(this.breakdowns.get(name) ?? new Map<string, number>())]
      .filter(([, count]) => count > 0)
      .sort(([ka, a], [kb, b]) => b - a || (ka < kb ? -1 : ka > kb ? 1 : 0))
      .slice(0, STATS_BREAKDOWN_LIMIT)
      .map(([key, count]) => ({ key, count }));
  }

  seriesFor(days: string[]): StatsSeriesPoint[] {
    return days.map((date) => ({ date, clicks: this.series.get(date) ?? 0 }));
  }
}

/** Map keys come from user data (referrer hosts); a Map is safe for '__proto__' and friends. */
function bump(m: Map<string, number>, key: string, n: number) {
  m.set(key, (m.get(key) ?? 0) + n);
}

export interface DayRange {
  from: string;
  to: string;
  fromMs: number;
  /** Start of the day after `to`. */
  toExclMs: number;
  days: string[];
}

/**
 * GET /links/:id/stats and GET /stats/overview (ARCHITECTURE §5, PLAN §3).
 *
 * Every read goes through an OwnedRepository with the caller's id, so another user's link is
 * 404 and their clicks are never counted. Days are Asia/Bangkok. Recent days come from raw
 * `clicks`, days older than STATS_RAW_DAYS from `linkDailyStats`; the split is per day, so a
 * range that crosses it is neither double counted nor missing a day.
 */
@Injectable()
export class StatsService {
  private readonly log = new Logger(StatsService.name);
  readonly cacheTtlSeconds = envInt('STATS_CACHE_TTL_SECONDS', 60, { min: 0, max: 3600 });
  /** For tests: the clock that decides "today" and the raw/rollup split. */
  now: () => number = () => Date.now();

  constructor(
    private readonly links: LinksRepository,
    private readonly clicks: ClicksRepository,
    private readonly daily: LinkDailyStatsRepository,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  static range(from: string | undefined, to: string | undefined): DayRange {
    const fromMs = from === undefined ? null : parseDay(from);
    const toMs = to === undefined ? null : parseDay(to);
    if (fromMs === null) throw new ApiError('VALIDATION_ERROR', 'from must be a valid YYYY-MM-DD');
    if (toMs === null) throw new ApiError('VALIDATION_ERROR', 'to must be a valid YYYY-MM-DD');
    if (fromMs > toMs) throw new ApiError('VALIDATION_ERROR', 'from must not be after to');
    const toExclMs = toMs + DAY_MS;
    const days = daysBetween(fromMs, toExclMs);
    if (days.length > STATS_MAX_RANGE_DAYS) {
      throw new ApiError(
        'VALIDATION_ERROR',
        `the range may cover at most ${STATS_MAX_RANGE_DAYS} days`,
      );
    }
    return { from: from!, to: to!, fromMs, toExclMs, days };
  }

  async linkStats(userId: string, id: string, from?: string, to?: string): Promise<LinkStats> {
    // Ownership first: another user's link is 404 even with a bad range (no existence oracle).
    const link = (await this.links.findById(userId, id)) as LinkRow | null;
    if (!link) throw new ApiError('NOT_FOUND');
    const range = StatsService.range(from, to);

    return this.cached(`link:${String(link._id)}`, userId, range, async () => {
      const totals = await this.collect(userId, range.fromMs, range.toExclMs, range.fromMs, {
        link: link._id,
        facets: BREAKDOWNS,
      });
      return {
        series: totals.seriesFor(range.days),
        byCountry: totals.breakdown('byCountry'),
        byDevice: totals.breakdown('byDevice'),
        byBrowser: totals.breakdown('byBrowser'),
        byReferrer: totals.breakdown('byReferrer'),
      };
    });
  }

  async overview(userId: string, from?: string, to?: string): Promise<StatsOverview> {
    const range = StatsService.range(from, to);
    return this.cached('overview', userId, range, async () => {
      // One pass over the previous period + the range; only the series covers both.
      const prevFromMs = range.fromMs - range.days.length * DAY_MS;
      const now = new Date(this.now());
      const [totals, totalLinks, activeLinks] = await Promise.all([
        this.collect(userId, prevFromMs, range.toExclMs, range.fromMs, {
          facets: ['byCountry', 'byDevice'],
          byLink: true,
        }),
        this.links.count(userId),
        this.links.count(userId, {
          isActive: true,
          status: trusted({ $ne: 'blocked' }),
          expiresAt: trusted({ $not: { $lte: now } }),
        }),
      ]);
      const series = totals.seriesFor(range.days);
      const previousTotalClicks = totals
        .seriesFor(daysBetween(prevFromMs, range.fromMs))
        .reduce((s, p) => s + p.clicks, 0);
      return {
        totalClicks: series.reduce((s, p) => s + p.clicks, 0),
        previousTotalClicks,
        totalLinks,
        activeLinks,
        series,
        topLinks: await this.topLinks(userId, totals.byLink),
        byCountry: totals.breakdown('byCountry'),
        byDevice: totals.breakdown('byDevice'),
      };
    });
  }

  /** Top links by clicks in the range; deleted links are skipped (they 404 everywhere else). */
  private async topLinks(userId: string, byLink: Map<string, number>) {
    const ranked = [...byLink]
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const candidates = ranked.slice(0, STATS_TOP_LINKS * 10);
    if (!candidates.length) return [];
    const rows = (await this.links.find(
      userId,
      { _id: trusted({ $in: candidates.map(([id]) => new Types.ObjectId(id)) }) },
      { projection: { code: 1, title: 1 } },
    )) as LinkRow[];
    const byId = new Map(rows.map((r) => [String(r._id), r]));
    const out = [];
    for (const [id, clicks] of candidates) {
      const l = byId.get(id);
      if (!l) continue;
      out.push({ id, code: l.code, title: l.title ?? '', clicks });
      if (out.length === STATS_TOP_LINKS) break;
    }
    return out;
  }

  /**
   * Sums clicks in [fromMs, toExclMs). The series covers the whole span; byLink and breakdowns
   * only [focusFromMs, toExclMs).
   */
  private async collect(
    userId: OwnerId,
    fromMs: number,
    toExclMs: number,
    focusFromMs: number,
    opts: { link?: Types.ObjectId; facets: readonly BreakdownName[]; byLink?: boolean },
  ): Promise<Totals> {
    const totals = new Totals();
    const rawFromMs = startOfDay(this.now()) - (STATS_RAW_DAYS - 1) * DAY_MS;
    const parts: [Source, number, number][] = [];
    if (fromMs < rawFromMs) parts.push([ROLLUP, fromMs, Math.min(toExclMs, rawFromMs)]);
    if (toExclMs > rawFromMs) parts.push([RAW, Math.max(fromMs, rawFromMs), toExclMs]);

    const results = await Promise.all(
      parts.map(([src, a, b]) => {
        const focus: PipelineStage.FacetPipelineStage[] =
          focusFromMs > a ? [{ $match: { [src.timeField]: { $gte: new Date(focusFromMs) } } }] : [];
        const facet: Record<string, PipelineStage.FacetPipelineStage[]> = {
          series: [{ $group: { _id: src.day, n: { $sum: src.count } } }],
        };
        if (opts.byLink) {
          facet.byLink = [...focus, { $group: { _id: src.link, n: { $sum: src.count } } }];
        }
        for (const name of opts.facets) facet[name] = [...focus, ...src.breakdown(name)];
        const match: Record<string, unknown> = {
          [src.timeField]: { $gte: new Date(a), $lt: new Date(b) },
        };
        if (opts.link) match[src === RAW ? 'meta.linkId' : 'linkId'] = opts.link;
        const repo = src === RAW ? this.clicks : this.daily;
        return repo.aggregate<Facets>(userId, [{ $facet: facet }], match);
      }),
    );
    for (const [f] of results) if (f) totals.add(f);
    return totals;
  }

  /** Redis cache for 1 minute (PLAN §3); a slow or dead Redis only skips the cache. */
  private async cached<T>(
    what: string,
    userId: string,
    range: DayRange,
    compute: () => Promise<T>,
  ): Promise<T> {
    if (!(this.cacheTtlSeconds > 0)) return compute();
    const key = `stats:v1:${userId}:${what}:${range.from}:${range.to}`;
    try {
      const hit = await withTimeout(this.redis.get(key), 250, 'stats cache read');
      if (hit) return JSON.parse(hit) as T;
    } catch (err) {
      this.log.warn(`stats cache read skipped: ${(err as Error).message}`);
    }
    const value = await compute();
    withTimeout(
      this.redis.set(key, JSON.stringify(value), 'EX', this.cacheTtlSeconds),
      250,
      'stats cache write',
    ).catch(() => undefined);
    return value;
  }
}
