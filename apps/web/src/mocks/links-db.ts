/**
 * Fake links and click stats for MSW. Click numbers come from a seeded hash, so the same link and day
 * always give the same count (stable tests, no storage of click rows).
 */
import type { Link } from '@/lib/api/links';
import type {
  LinkStats,
  StatsBreakdownItem,
  StatsOverview,
  StatsSeriesPoint,
} from '@shortlink/shared';
import { addDays, bangkokDate, daysBetween } from '@/lib/dates';

export interface MockLink extends Link {
  userId: string;
  deletedAt: string | null;
}

export const SHORT_ORIGIN = 'https://short.macdev.online';

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Clicks of one link on one day: 0..weight, zero for days before the link existed. */
export function dailyClicks(
  link: Pick<MockLink, 'id' | 'createdAt'>,
  date: string,
  weight: number,
) {
  if (date < link.createdAt.slice(0, 10)) return 0;
  return hash(`${link.id}:${date}`) % (weight + 1);
}

const SEED: { code: string; url: string; title: string; weight: number; extra?: Partial<Link> }[] =
  [
    {
      code: 'promo',
      url: 'https://shop.example.com/campaign/summer-2026',
      title: 'โปรหน้าร้อน',
      weight: 40,
    },
    { code: 'cv', url: 'https://portfolio.example.com/resume.pdf', title: 'เรซูเม่', weight: 12 },
    {
      code: 'old',
      url: 'https://blog.example.com/2020/post',
      title: 'บทความเก่า',
      weight: 1,
      extra: { isActive: false },
    },
    {
      code: 'x9qa7kd',
      url: 'https://unknown.example.net/login',
      title: '',
      weight: 0,
      extra: { status: 'flagged' },
    },
    {
      code: 'bad1234',
      url: 'https://phish.example.org/verify',
      title: 'ลิงก์ที่ถูกระงับ',
      weight: 0,
      extra: { status: 'blocked' },
    },
    {
      code: 'event',
      url: 'https://events.example.com/bangkok-meetup-2026?utm_source=line&utm_medium=social',
      title: 'งานมีตอัปกรุงเทพ',
      weight: 20,
    },
  ];

export function seedLinks(userId: string, now = new Date()): MockLink[] {
  const today = bangkokDate(now);
  const links: MockLink[] = SEED.map((s, i) => ({
    id: (hash(`${userId}:${s.code}`).toString(16) + '0'.repeat(24)).slice(0, 24),
    code: s.code,
    shortUrl: `${SHORT_ORIGIN}/${s.code}`,
    originalUrl: s.url,
    title: s.title,
    isActive: true,
    status: 'ok',
    clickCount: 0,
    createdAt: `${addDays(today, -120 + i * 7)}T03:00:00.000Z`,
    updatedAt: `${addDays(today, -120 + i * 7)}T03:00:00.000Z`,
    userId,
    deletedAt: null,
    ...s.extra,
  }));
  // 20 older ones so the list has a second page and page 1 shows every status.
  for (let i = 1; i <= 20; i += 1) {
    const code = `item${String(i).padStart(2, '0')}`;
    links.push({
      id: (hash(`${userId}:${code}`).toString(16) + 'f'.repeat(24)).slice(0, 24),
      code,
      shortUrl: `${SHORT_ORIGIN}/${code}`,
      originalUrl: `https://docs.example.com/guide/${i}`,
      title: `คู่มือตอนที่ ${i}`,
      isActive: true,
      status: 'ok',
      clickCount: 0,
      createdAt: `${addDays(today, -150 + i)}T05:00:00.000Z`,
      updatedAt: `${addDays(today, -150 + i)}T05:00:00.000Z`,
      userId,
      deletedAt: null,
    });
  }
  for (const link of links) link.clickCount = sumClicks(link, addDays(today, -365), today);
  return links;
}

/** Weight lives in the code so new links (weight 3) also get some clicks. */
export function weightOf(link: Pick<MockLink, 'code'>): number {
  return SEED.find((s) => s.code === link.code)?.weight ?? 3;
}

function sumClicks(link: MockLink, from: string, to: string) {
  let total = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) total += dailyClicks(link, d, weightOf(link));
  return total;
}

export function seriesOf(links: MockLink[], from: string, to: string): StatsSeriesPoint[] {
  const out: StatsSeriesPoint[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    out.push({ date: d, clicks: links.reduce((n, l) => n + dailyClicks(l, d, weightOf(l)), 0) });
  }
  return out;
}

/** Splits a total into fixed shares; keys sorted by count desc then key, like the API. */
function split(total: number, shares: [string, number][]): StatsBreakdownItem[] {
  if (total === 0) return [];
  const sum = shares.reduce((n, [, w]) => n + w, 0);
  let left = total;
  const out = shares.map(([key, w], i) => {
    const count = i === shares.length - 1 ? left : Math.floor((total * w) / sum);
    left -= count;
    return { key, count };
  });
  return out
    .filter((b) => b.count > 0)
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

const COUNTRY: [string, number][] = [
  ['TH', 72],
  ['US', 12],
  ['JP', 6],
  ['SG', 4],
  ['ZZ', 3],
  ['GB', 3],
];
const DEVICE: [string, number][] = [
  ['mobile', 64],
  ['desktop', 30],
  ['tablet', 5],
  ['other', 1],
];
const BROWSER: [string, number][] = [
  ['Chrome', 46],
  ['Safari', 30],
  ['LINE', 12],
  ['Facebook', 6],
  ['Edge', 4],
  ['Other', 2],
];
const REFERRER: [string, number][] = [
  ['direct', 40],
  ['facebook.com', 33],
  ['line.me', 18],
  ['google.com', 9],
];

export function linkStats(link: MockLink, from: string, to: string): LinkStats {
  const series = seriesOf([link], from, to);
  const total = series.reduce((n, d) => n + d.clicks, 0);
  return {
    series,
    byCountry: split(total, COUNTRY),
    byDevice: split(total, DEVICE),
    byBrowser: split(total, BROWSER),
    byReferrer: split(total, REFERRER),
  };
}

export function overview(links: MockLink[], from: string, to: string): StatsOverview {
  const live = links.filter((l) => !l.deletedAt);
  const series = seriesOf(live, from, to);
  const totalClicks = series.reduce((n, d) => n + d.clicks, 0);
  const span = daysBetween(from, to) + 1;
  const previous = seriesOf(live, addDays(from, -span), addDays(from, -1));
  const topLinks = live
    .map((l) => ({
      id: l.id,
      code: l.code,
      title: l.title,
      clicks: seriesOf([l], from, to).reduce((n, d) => n + d.clicks, 0),
    }))
    .filter((t) => t.clicks > 0)
    .sort((a, b) => b.clicks - a.clicks || a.code.localeCompare(b.code))
    .slice(0, 5);
  return {
    totalClicks,
    previousTotalClicks: previous.reduce((n, d) => n + d.clicks, 0),
    totalLinks: live.length,
    activeLinks: live.filter((l) => l.isActive && l.status !== 'blocked').length,
    series,
    topLinks,
    byCountry: split(totalClicks, COUNTRY),
    byDevice: split(totalClicks, DEVICE),
  };
}
