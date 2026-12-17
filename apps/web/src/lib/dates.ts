/** Calendar dates are Asia/Bangkok (UTC+7, no DST), formatted YYYY-MM-DD, like the API. */
export const TIME_ZONE = 'Asia/Bangkok';

const ymd = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function bangkokDate(at: Date = new Date()): string {
  return ymd.format(at);
}

/** Pure calendar math on YYYY-MM-DD (UTC noon avoids any DST edge). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

export const RANGE_OPTIONS = [7, 30, 90] as const;
export type RangeDays = (typeof RANGE_OPTIONS)[number];

/** Last `days` days ending today (inclusive), Bangkok time. */
export function lastDays(days: number, now: Date = new Date()) {
  const to = bangkokDate(now);
  return { from: addDays(to, -(days - 1)), to };
}

const shortDate = new Intl.DateTimeFormat('th-TH', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const longDate = new Intl.DateTimeFormat('th-TH', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** "17 ธ.ค." for a YYYY-MM-DD calendar date. */
export function formatShortDate(date: string): string {
  return shortDate.format(new Date(`${date}T12:00:00Z`));
}

export function formatLongDate(date: string): string {
  return longDate.format(new Date(`${date}T12:00:00Z`));
}

/** Date-time of an ISO timestamp, shown in Bangkok time, 24-hour. */
export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('th-TH', {
    dateStyle: 'medium',
    timeStyle: 'short',
    hourCycle: 'h23',
    timeZone: TIME_ZONE,
  }).format(new Date(iso));
}

const numberFormat = new Intl.NumberFormat('th-TH');

/** "1,234" */
export function numberTh(value: number): string {
  return numberFormat.format(value);
}
