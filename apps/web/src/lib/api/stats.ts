import type { LinkStats, StatsOverview } from '@shortlink/shared';
import { apiRequest } from './client';
import { toQueryString } from './links';

/** Both days required, Asia/Bangkok YYYY-MM-DD; the API rejects more than STATS_MAX_RANGE_DAYS. */
export interface DateRange {
  from: string;
  to: string;
}

export const statsApi = {
  overview: (range: DateRange, signal?: AbortSignal) =>
    apiRequest<StatsOverview>(`/stats/overview${toQueryString(range)}`, { signal }),
  link: (id: string, range: DateRange, signal?: AbortSignal) =>
    apiRequest<LinkStats>(`/links/${encodeURIComponent(id)}/stats${toQueryString(range)}`, {
      signal,
    }),
};
