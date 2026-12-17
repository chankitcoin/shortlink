import { http, HttpResponse, delay } from 'msw';
import {
  ALIAS_REGEX,
  CODE_ALPHABET,
  MAX_URL_LENGTH,
  STATS_MAX_RANGE_DAYS,
  isReservedAlias,
  normalizeCode,
} from '@shortlink/shared';
import type { ErrorCode } from '@shortlink/shared';
import type { Link, LinkSort } from '@/lib/api/links';
import { daysBetween } from '@/lib/dates';
import { readDb, writeDb } from './db';
import { type MockLink, SHORT_ORIGIN, linkStats, overview } from './links-db';

const api = (path: string) => `*/api/v1${path}`;
const fail = (status: number, code: ErrorCode, init: ResponseInit = {}) =>
  HttpResponse.json({ error: { code, message: code } }, { ...init, status });

/** Fake QR-looking PNG (not a scannable code). The real image comes from GET /links/{id}/qr. */
const QR_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAOgAAADoAQAAAADN0pXVAAAA5UlEQVR42u2YsQ7EMAxCH6f8/y9zQ+PUqdrbD7VDhnpCGLAt8+P78Fb/u4qLYGPwXsrDKyMDCLAwaMKWA/kdE+tBrIXWm97tNljO1u/ovX10sZSO1yXlUnH5ViZede0CJ8OR/twMWXiBz/Qr3HPXYLv+puZvz125xW+sP3ftWsupQ/V7q12Bc/1qh7maOnK+0mFRGKQ2ZYnw+XnTrjL9Sn7Sbixe8RhIsfvCbSCl3zeuU1bifDVqPdK0KHW20/15b+rs+8aZu5KmjyXfN3ru1tqffN+4ajdXv1oE74GUvB8lOtJbhS9FZo698iEPzQAAAABJRU5ErkJggg==';

function currentUser(request: Request) {
  const id = request.headers.get('Authorization')?.match(/^Bearer mock-access\.(.+)$/)?.[1];
  return id ? (readDb().users.find((u) => u.id === id) ?? null) : null;
}

function toLink(link: MockLink): Link {
  const {
    id,
    code,
    shortUrl,
    originalUrl,
    title,
    isActive,
    status,
    clickCount,
    createdAt,
    updatedAt,
  } = link;
  return {
    id,
    code,
    shortUrl,
    originalUrl,
    title,
    isActive,
    status,
    clickCount,
    createdAt,
    updatedAt,
  };
}

/**
 * Mock URL checks, triggered by the host name so tests can reach every error code:
 * not http(s) → URL_INVALID, "localhost"/IP/one-word host → URL_PRIVATE_NETWORK,
 * contains "unsafe" or "phish" → URL_UNSAFE, our domain → URL_SELF_REFERENCE,
 * contains "ratelimit" → 429, contains "down" → 503.
 */
function checkUrl(raw: unknown) {
  if (typeof raw !== 'string' || !raw || raw.length > MAX_URL_LENGTH)
    return fail(400, 'VALIDATION_ERROR');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail(400, 'URL_INVALID');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    return fail(400, 'URL_INVALID');
  }
  const host = url.hostname;
  if (
    host === 'localhost' ||
    /^[\d.]+$|^\[/.test(host) ||
    !host.includes('.') ||
    /\.(local|internal)$/.test(host)
  ) {
    return fail(400, 'URL_PRIVATE_NETWORK');
  }
  if (host.endsWith(new URL(SHORT_ORIGIN).hostname)) return fail(400, 'URL_SELF_REFERENCE');
  if (/unsafe|phish/.test(host)) return fail(400, 'URL_UNSAFE');
  if (host.includes('ratelimit'))
    return fail(429, 'RATE_LIMITED', { headers: { 'Retry-After': '720' } });
  if (host.includes('down')) return fail(503, 'SERVICE_UNAVAILABLE');
  return null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function checkRange(url: URL) {
  const from = url.searchParams.get('from') ?? '';
  const to = url.searchParams.get('to') ?? '';
  if (
    !DATE.test(from) ||
    !DATE.test(to) ||
    from > to ||
    daysBetween(from, to) + 1 > STATS_MAX_RANGE_DAYS
  )
    return null;
  return { from, to };
}

const SORTS: Record<LinkSort, (a: MockLink, b: MockLink) => number> = {
  '-createdAt': (a, b) => b.createdAt.localeCompare(a.createdAt),
  createdAt: (a, b) => a.createdAt.localeCompare(b.createdAt),
  '-clickCount': (a, b) => b.clickCount - a.clickCount,
  clickCount: (a, b) => a.clickCount - b.clickCount,
};

function randomCode() {
  let code = '';
  for (let i = 0; i < 7; i += 1)
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return code;
}

/** Links + stats endpoints of docs/openapi.yaml, with the overview shape agreed for phase 3. */
export const linkHandlers = [
  http.get(api('/links'), async ({ request }) => {
    await delay(120);
    const user = currentUser(request);
    if (!user) return fail(401, 'UNAUTHORIZED');
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const status = url.searchParams.get('status');
    const isActive = url.searchParams.get('isActive');
    const page = Number(url.searchParams.get('page') ?? 1);
    const limit = Number(url.searchParams.get('limit') ?? 20);
    const sort = (url.searchParams.get('sort') ?? '-createdAt') as LinkSort;
    if (!(sort in SORTS) || !(limit >= 1 && limit <= 100) || !(page >= 1))
      return fail(400, 'VALIDATION_ERROR');
    if (status && !['ok', 'flagged', 'blocked'].includes(status))
      return fail(400, 'VALIDATION_ERROR');
    // Like the API: only the strings "true" and "false" are accepted.
    if (isActive !== null && isActive !== 'true' && isActive !== 'false')
      return fail(400, 'VALIDATION_ERROR');
    const mine = readDb()
      .links.filter((l) => l.userId === user.id && !l.deletedAt)
      .filter((l) => !status || l.status === status)
      .filter((l) => isActive === null || l.isActive === (isActive === 'true'))
      .filter(
        (l) => !q || [l.title, l.originalUrl, l.code].some((f) => f.toLowerCase().includes(q)),
      )
      .sort(SORTS[sort]);
    return HttpResponse.json({
      items: mine.slice((page - 1) * limit, page * limit).map(toLink),
      total: mine.length,
      page,
    });
  }),

  http.post(api('/links'), async ({ request }) => {
    await delay(200);
    const user = currentUser(request);
    if (!user) return fail(401, 'UNAUTHORIZED');
    if (!user.emailVerified) return fail(403, 'EMAIL_NOT_VERIFIED');
    const body = (await request.json()) as Record<string, unknown>;
    const bad = checkUrl(body.originalUrl);
    if (bad) return bad;
    const db = readDb();
    let code: string;
    if (body.alias !== undefined && body.alias !== '') {
      if (typeof body.alias !== 'string') return fail(400, 'VALIDATION_ERROR');
      code = normalizeCode(body.alias);
      if (!ALIAS_REGEX.test(code)) return fail(400, 'VALIDATION_ERROR');
      if (isReservedAlias(code)) return fail(400, 'ALIAS_RESERVED');
      if (db.links.some((l) => l.code === code)) return fail(409, 'ALIAS_TAKEN');
    } else {
      code = randomCode();
    }
    const now = new Date().toISOString();
    const link: MockLink = {
      id: Array.from({ length: 24 }, () => Math.floor(Math.random() * 16).toString(16)).join(''),
      code,
      shortUrl: `${SHORT_ORIGIN}/${code}`,
      originalUrl: body.originalUrl as string,
      title: typeof body.title === 'string' ? body.title.trim() : '',
      isActive: true,
      status: 'ok',
      clickCount: 0,
      createdAt: now,
      updatedAt: now,
      userId: user.id,
      deletedAt: null,
    };
    db.links.push(link);
    writeDb(db);
    return HttpResponse.json({ link: toLink(link) }, { status: 201 });
  }),

  http.get(api('/links/:id'), async ({ request, params }) => {
    await delay(80);
    const user = currentUser(request);
    if (!user) return fail(401, 'UNAUTHORIZED');
    const link = readDb().links.find(
      (l) => l.id === params.id && l.userId === user.id && !l.deletedAt,
    );
    return link ? HttpResponse.json({ link: toLink(link) }) : fail(404, 'NOT_FOUND');
  }),

  http.patch(api('/links/:id'), async ({ request, params }) => {
    await delay(150);
    const user = currentUser(request);
    if (!user) return fail(401, 'UNAUTHORIZED');
    const db = readDb();
    const link = db.links.find((l) => l.id === params.id && l.userId === user.id && !l.deletedAt);
    if (!link) return fail(404, 'NOT_FOUND');
    const body = (await request.json()) as Record<string, unknown>;
    const keys = Object.keys(body);
    if (!keys.length || keys.some((k) => !['originalUrl', 'title', 'isActive'].includes(k))) {
      return fail(400, 'VALIDATION_ERROR');
    }
    if (body.originalUrl !== undefined) {
      const bad = checkUrl(body.originalUrl);
      if (bad) return bad;
      link.originalUrl = body.originalUrl as string;
    }
    if (body.title !== undefined) {
      if (typeof body.title !== 'string') return fail(400, 'VALIDATION_ERROR');
      link.title = body.title.trim();
    }
    if (body.isActive !== undefined) {
      if (typeof body.isActive !== 'boolean') return fail(400, 'VALIDATION_ERROR');
      link.isActive = body.isActive;
    }
    link.updatedAt = new Date().toISOString();
    writeDb(db);
    return HttpResponse.json({ link: toLink(link) });
  }),

  http.delete(api('/links/:id'), async ({ request, params }) => {
    await delay(150);
    const user = currentUser(request);
    if (!user) return fail(401, 'UNAUTHORIZED');
    const db = readDb();
    const link = db.links.find((l) => l.id === params.id && l.userId === user.id && !l.deletedAt);
    if (!link) return fail(404, 'NOT_FOUND');
    link.deletedAt = new Date().toISOString();
    writeDb(db);
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(api('/links/:id/qr'), ({ request, params }) => {
    const user = currentUser(request);
    if (!user) return fail(401, 'UNAUTHORIZED');
    const link = readDb().links.find(
      (l) => l.id === params.id && l.userId === user.id && !l.deletedAt,
    );
    if (!link) return fail(404, 'NOT_FOUND');
    const format = new URL(request.url).searchParams.get('format') ?? 'png';
    if (format === 'svg') {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><rect width="29" height="29" fill="#fff"/><path d="M2 2h7v7H2zM20 2h7v7h-7zM2 20h7v7H2z" fill="none" stroke="#000"/><text x="14.5" y="16" font-size="3" text-anchor="middle">${link.code}</text></svg>`;
      return new HttpResponse(svg, { headers: { 'Content-Type': 'image/svg+xml' } });
    }
    if (format !== 'png') return fail(400, 'VALIDATION_ERROR');
    const bytes = Uint8Array.from(atob(QR_PNG), (c) => c.charCodeAt(0));
    return new HttpResponse(bytes, { headers: { 'Content-Type': 'image/png' } });
  }),

  http.get(api('/links/:id/stats'), async ({ request, params }) => {
    await delay(150);
    const user = currentUser(request);
    if (!user) return fail(401, 'UNAUTHORIZED');
    const link = readDb().links.find(
      (l) => l.id === params.id && l.userId === user.id && !l.deletedAt,
    );
    if (!link) return fail(404, 'NOT_FOUND');
    const range = checkRange(new URL(request.url));
    if (!range) return fail(400, 'VALIDATION_ERROR');
    return HttpResponse.json(linkStats(link, range.from, range.to));
  }),

  http.get(api('/stats/overview'), async ({ request }) => {
    await delay(150);
    const user = currentUser(request);
    if (!user) return fail(401, 'UNAUTHORIZED');
    const range = checkRange(new URL(request.url));
    if (!range) return fail(400, 'VALIDATION_ERROR');
    const mine = readDb().links.filter((l) => l.userId === user.id);
    return HttpResponse.json(overview(mine, range.from, range.to));
  }),
];
