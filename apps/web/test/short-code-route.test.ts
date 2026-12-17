/**
 * The /:code rewrite pattern, checked with Next's own matcher (same options as
 * next/dist/server/lib/router-utils/filesystem.js uses for rewrites).
 */
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { modifyRouteRegex } from 'next/dist/lib/redirect-status';
import {
  ALIAS_REGEX,
  CODE_ALPHABET,
  FORBIDDEN_ALIASES,
  RESERVED_ALIASES,
  isValidAlias,
} from '@shortlink/shared';
import {
  SHORT_CODE_EXCLUDED,
  SHORT_CODE_SOURCE,
  shortCodeRewrite,
} from '../src/lib/short-code-route';

function matcher(caseSensitive?: boolean) {
  return getPathMatch(SHORT_CODE_SOURCE, {
    strict: true,
    removeUnnamedParams: true,
    regexModifier: (r: string) => modifyRouteRegex(r),
    sensitive: caseSensitive,
  });
}
const match = matcher();
const code = (path: string) => {
  const m = match(path);
  return m ? m.code : null;
};

describe('short code rewrite pattern', () => {
  it('matches random codes and aliases, upper-case too', () => {
    expect(code('/abc1234')).toBe('abc1234');
    expect(code('/0000000')).toBe('0000000');
    expect(code('/my-alias')).toBe('my-alias');
    expect(code('/my_alias_2027')).toBe('my_alias_2027');
    expect(code('/ABC1234')).toBe('ABC1234');
    expect(code('/Promo-Dec')).toBe('Promo-Dec');
    expect(code('/abc')).toBe('abc');
    expect(code('/' + 'a'.repeat(32))).toBe('a'.repeat(32));
  });

  it('matches every valid alias shape (fuzz against ALIAS_REGEX + reserved list)', () => {
    const chars = CODE_ALPHABET + '_-';
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (let i = 0; i < 3000; i++) {
      const len = 1 + rnd(35);
      let s = '';
      for (let j = 0; j < len; j++) s += chars[rnd(chars.length)];
      expect({ s, ok: code('/' + s) !== null }).toEqual({ s, ok: isValidAlias(s) });
    }
  });

  it('never matches reserved or forbidden words, in any case', () => {
    for (const w of [...RESERVED_ALIASES, ...FORBIDDEN_ALIASES]) {
      for (const v of [w, w.toUpperCase(), w[0]!.toUpperCase() + w.slice(1)]) {
        expect({ v, m: code('/' + v) }).toEqual({ v, m: null });
        // Still blocked if the route is ever switched to caseSensitive: true.
        expect({ v, m: matcher(true)('/' + v) }).toEqual({ v, m: false });
      }
    }
  });

  it('keeps web routes, Next internals and static files on the web app', () => {
    for (const p of [
      '/',
      '/app',
      '/app/links',
      '/app/settings',
      '/auth',
      '/auth/forgot-password',
      '/auth/reset-password',
      '/auth/verify-email',
      '/login',
      '/register',
      '/_next',
      '/_next/static/chunks/main.js',
      '/_not-found',
      '/404',
      '/500',
      '/api',
      '/api/v1/r/abc1234',
      '/favicon.ico',
      '/robots.txt',
      '/sitemap.xml',
      '/mockServiceWorker.js',
      '/abc1234.png',
    ]) {
      expect({ p, m: code(p) }).toEqual({ p, m: null });
    }
  });

  it('rejects wrong shapes', () => {
    for (const p of [
      '/ab',
      '/' + 'a'.repeat(33),
      '/-abc',
      '/abc-',
      '/_abc',
      '/abc_',
      '/ab%20c',
      '/abc/def',
      '/abc.def',
      '/ก ข ค',
    ]) {
      expect({ p, m: code(p) }).toEqual({ p, m: null });
    }
    // Words that only start with a reserved word are normal aliases.
    expect(code('/apple')).toBe('apple');
    expect(code('/loginx')).toBe('loginx');
    expect(code('/status-2027')).toBe('status-2027');
  });

  it('excluded list covers shared reserved words and stays regex-safe', () => {
    for (const w of [...RESERVED_ALIASES, ...FORBIDDEN_ALIASES]) {
      expect(SHORT_CODE_EXCLUDED).toContain(w);
    }
    for (const w of SHORT_CODE_EXCLUDED) expect(w).toMatch(/^[a-z0-9_-]+$/);
    expect(ALIAS_REGEX.test('abc1234')).toBe(true);
  });
});

describe('next.config rewrites', () => {
  const saved = process.env.API_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.API_URL;
    else process.env.API_URL = saved;
    vi.resetModules();
  });

  async function loadRewrites(apiUrl: string | undefined) {
    if (apiUrl === undefined) delete process.env.API_URL;
    else process.env.API_URL = apiUrl;
    vi.resetModules();
    const { default: config } = await import('../next.config');
    return config.rewrites!();
  }

  it('adds /:code -> API /api/v1/r/:code as a plain (afterFiles) rewrite after the /api/v1 proxy', async () => {
    expect(await loadRewrites('http://api:4000')).toEqual([
      { source: '/api/v1/:path*', destination: 'http://api:4000/api/v1/:path*' },
      { source: SHORT_CODE_SOURCE, destination: 'http://api:4000/api/v1/r/:code' },
    ]);
  });

  it('has no rewrites without API_URL (MSW mock mode)', async () => {
    expect(await loadRewrites(undefined)).toEqual([]);
  });

  it('drops a trailing slash in API_URL for the redirect route', () => {
    expect(shortCodeRewrite('http://api:4000/').destination).toBe('http://api:4000/api/v1/r/:code');
  });
});
