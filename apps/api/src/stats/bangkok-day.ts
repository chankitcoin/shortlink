/**
 * Calendar days in Asia/Bangkok (STATS_TIMEZONE). Bangkok is UTC+7 all year (no DST),
 * so a fixed offset gives the same day boundaries as Mongo `$dateTrunc` with that timezone.
 */
export const DAY_MS = 24 * 60 * 60 * 1000;
const OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Start of the Bangkok day `YYYY-MM-DD` as a UTC epoch ms, or null if it is not a real date. */
export function parseDay(day: string): number | null {
  if (!DAY_RE.test(day)) return null;
  const utc = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(utc) || new Date(utc).toISOString().slice(0, 10) !== day) return null;
  return utc - OFFSET_MS;
}

/** The Bangkok calendar date of an instant. */
export function dayKey(instantMs: number): string {
  return new Date(instantMs + OFFSET_MS).toISOString().slice(0, 10);
}

/** Start of the Bangkok day containing `instantMs`. */
export function startOfDay(instantMs: number): number {
  return Math.floor((instantMs + OFFSET_MS) / DAY_MS) * DAY_MS - OFFSET_MS;
}

/** Every day key in [fromMs, toExclMs), both day starts. */
export function daysBetween(fromMs: number, toExclMs: number): string[] {
  const out: string[] = [];
  for (let t = fromMs; t < toExclMs; t += DAY_MS) out.push(dayKey(t));
  return out;
}
