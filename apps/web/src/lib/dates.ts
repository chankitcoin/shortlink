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

const mediumDate = new Intl.DateTimeFormat('th-TH', {
  day: 'numeric',
  month: 'short',
  year: '2-digit',
  timeZone: 'UTC',
});

/** "15 ธ.ค. 69": the one date format shown in the UI (tooltips, tables, "created"). */
export function formatDate(date: string): string {
  return mediumDate.format(new Date(`${date}T12:00:00Z`));
}

/** Date-time of an ISO timestamp, shown in Bangkok time, 24-hour. */
export function formatDateTime(iso: string): string {
  const time = new Intl.DateTimeFormat('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: TIME_ZONE,
  }).format(new Date(iso));
  return `${formatDate(bangkokDate(new Date(iso)))} ${time} น.`;
}

const numberFormat = new Intl.NumberFormat('th-TH');

/** "1,234" */
export function numberTh(value: number): string {
  return numberFormat.format(value);
}
