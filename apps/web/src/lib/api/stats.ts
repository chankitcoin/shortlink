import { apiRequest } from './client';
import { toQueryString } from './links';

/** One entry per day, zero-filled. `date` is an Asia/Bangkok calendar date (YYYY-MM-DD). */
export type Series = { date: string; clicks: number }[];
/** Sorted by count desc, then key. */
export type Breakdown = { key: string; count: number }[];

export interface DateRange {
  from: string;
  to: string;
}

/** GET /links/{id}/stats */
export interface LinkStats {
  series: Series;
  byCountry: Breakdown;
  byDevice: Breakdown;
  byBrowser: Breakdown;
  byReferrer: Breakdown;
}

/** GET /stats/overview (shape agreed with ภูมิ for phase 3). */
export interface StatsOverview {
  totalClicks: number;
  previousTotalClicks: number;
  totalLinks: number;
  activeLinks: number;
  series: Series;
  topLinks: { id: string; code: string; title: string; clicks: number }[];
  byCountry: Breakdown;
  byDevice: Breakdown;
}

export const statsApi = {
  overview: (range: DateRange, signal?: AbortSignal) =>
    apiRequest<StatsOverview>(`/stats/overview${toQueryString(range)}`, { signal }),
  link: (id: string, range: DateRange, signal?: AbortSignal) =>
    apiRequest<LinkStats>(`/links/${encodeURIComponent(id)}/stats${toQueryString(range)}`, {
      signal,
    }),
};
