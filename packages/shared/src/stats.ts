/**
 * Stats API shapes (ARCHITECTURE §5, §10.1). Days are Asia/Bangkok calendar dates (YYYY-MM-DD).
 * Breakdowns are arrays, sorted by count (high → low), then key; keys may contain dots.
 */
export interface StatsBreakdownItem {
  key: string;
  count: number;
}

export interface StatsSeriesPoint {
  /** YYYY-MM-DD, Asia/Bangkok. Every day of the range is present, zero-filled. */
  date: string;
  clicks: number;
}

/** GET /links/:id/stats */
export interface LinkStats {
  series: StatsSeriesPoint[];
  /** ISO 3166-1 alpha-2, 'ZZ' when unknown. */
  byCountry: StatsBreakdownItem[];
  /** 'desktop' | 'mobile' | 'tablet' | 'other' (bots are not recorded). */
  byDevice: StatsBreakdownItem[];
  /** e.g. 'Chrome', 'Safari', 'LINE', 'Other'. */
  byBrowser: StatsBreakdownItem[];
  /** Referrer host without `www.`, or 'direct'. */
  byReferrer: StatsBreakdownItem[];
}

export interface StatsTopLink {
  id: string;
  code: string;
  title: string;
  /** Clicks in the requested range. */
  clicks: number;
}

/** GET /stats/overview */
export interface StatsOverview {
  totalClicks: number;
  /** Clicks in the range of the same length right before `from`. */
  previousTotalClicks: number;
  /** Links not deleted, whatever the range. */
  totalLinks: number;
  /** Not deleted, isActive, status not blocked, not expired. */
  activeLinks: number;
  series: StatsSeriesPoint[];
  /** At most 5, deleted links excluded. */
  topLinks: StatsTopLink[];
  byCountry: StatsBreakdownItem[];
  byDevice: StatsBreakdownItem[];
}

/** Longest accepted range, both days included. */
export const STATS_MAX_RANGE_DAYS = 366;
/** Breakdowns return at most this many entries. */
export const STATS_BREAKDOWN_LIMIT = 100;
export const STATS_TOP_LINKS = 5;
