import type { DeviceType } from '../database/schemas/click.schema';

/**
 * Pure helpers that turn request data into the anonymous fields stored in `clicks`.
 * Runs in the redirect handler, so the raw IP never reaches Redis or MongoDB.
 */

/** `clicks.country` is 2 chars (schema maxlength 2); the schema documents 'ZZ' for unknown. */
export const UNKNOWN_COUNTRY = 'ZZ';
export const DIRECT_REFERRER = 'direct';

/** Cloudflare `CF-IPCountry`: ISO alpha-2, `XX` = unknown, `T1` = Tor. Anything else → unknown. */
export function countryFrom(header: string | string[] | undefined): string {
  const v = (Array.isArray(header) ? header[0] : header)?.trim().toUpperCase();
  if (!v || !/^[A-Z][A-Z0-9]$/.test(v) || v === 'XX') return UNKNOWN_COUNTRY;
  return v;
}

/** Host of the Referer only (no path/query, they can carry personal data). */
export function referrerHost(header: string | string[] | undefined): string {
  const v = Array.isArray(header) ? header[0] : header;
  if (!v) return DIRECT_REFERRER;
  try {
    const u = new URL(v);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return DIRECT_REFERRER;
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    return host ? host.slice(0, 255) : DIRECT_REFERRER;
  } catch {
    return DIRECT_REFERRER;
  }
}

export interface ParsedUA {
  device: DeviceType;
  browser: string;
  isBot: boolean;
}

/**
 * Obvious automated clients: crawlers, link-preview fetchers and HTTP libraries.
 * Kept deliberately conservative: when in doubt the click counts.
 */
const BOT_RE =
  /bot\b|bot\/|crawl|spider|slurp|facebookexternalhit|facebookcatalog|embedly|preview|^whatsapp\/|headlesschrome|phantomjs|lighthouse|pingdom|uptime|monitor|^curl\/|^wget\/|python-requests|python-urllib|aiohttp|httpx|go-http-client|okhttp|axios\/|node-fetch|undici|^java\/|libwww|httpclient|scrapy|feedfetcher|^$/i;

const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/\bLine\//, 'LINE'],
  [/FBAN|FBAV|FB_IAB/, 'Facebook'],
  [/Instagram/, 'Instagram'],
  [/TikTok|musical_ly|BytedanceWebview/, 'TikTok'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Version\/[\d.]+.*Safari\//, 'Safari'],
];

export function parseUserAgent(header: string | string[] | undefined): ParsedUA {
  const ua = ((Array.isArray(header) ? header[0] : header) ?? '').trim().slice(0, 512);
  if (BOT_RE.test(ua)) return { device: 'bot', browser: 'Bot', isBot: true };

  let device: DeviceType = 'desktop';
  if (/iPad|Tablet|PlayBook|Silk|Kindle|(Android(?!.*Mobile))/i.test(ua)) device = 'tablet';
  else if (/Mobi|iPhone|iPod|Android|Windows Phone/i.test(ua)) device = 'mobile';
  else if (!/Windows NT|Macintosh|X11|Linux|CrOS/i.test(ua)) device = 'other';

  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1] ?? 'Other';
  return { device, browser, isBot: false };
}
