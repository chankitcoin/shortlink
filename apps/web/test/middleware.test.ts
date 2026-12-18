import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import nextConfig from '../next.config';
import { config, middleware } from '@/middleware';

const runsOn = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig, url });

/** URL of every page.tsx: route groups dropped, [param] filled in. */
function pageUrls(dir = join(__dirname, '../src/app'), url = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) {
      const segment = /^\(.*\)$/.test(e.name) ? '' : `/${e.name.replace(/^\[.*\]$/, 'x1')}`;
      return pageUrls(join(dir, e.name), url + segment);
    }
    return e.name === 'page.tsx' ? [url || '/'] : [];
  });
}

describe('CSP nonce middleware', () => {
  it('runs on every page', () => {
    const urls = pageUrls();
    expect(urls.length).toBeGreaterThan(8);
    expect(urls.filter((u) => !runsOn(u))).toEqual([]);
  });

  it('never runs on short links, the API or static files', () => {
    const urls = [
      '/abc1234',
      '/My-Alias',
      '/apple',
      '/login2',
      '/api/v1/links',
      '/api/v1/r/abc1234',
      '/_next/static/chunks/main.js',
      '/favicon.ico',
      '/mockServiceWorker.js',
    ];
    expect(urls.filter(runsOn)).toEqual([]);
  });

  it('sends a fresh nonce to the browser and to Next, ignoring one sent by the client', () => {
    const run = () => {
      const req = new NextRequest('https://s.example/login', { headers: { 'x-nonce': 'evil' } });
      const res = middleware(req);
      const csp = res.headers.get('content-security-policy')!;
      const nonce = /script-src [^;]*'nonce-([^']+)'/.exec(csp)![1]!;
      expect(csp).not.toMatch(/script-src [^;]*'unsafe-inline'/);
      expect(res.headers.get('x-middleware-request-x-nonce')).toBe(nonce);
      expect(res.headers.get('x-middleware-request-content-security-policy')).toBe(csp);
      return nonce;
    };
    const a = run();
    expect(atob(a)).toHaveLength(36);
    expect(run()).not.toBe(a);
  });

  it('allows the Sentry host only when a DSN is set, like the fallback policy', () => {
    const connectSrc = () =>
      middleware(new NextRequest('https://s.example/login'))
        .headers.get('content-security-policy')!
        .split('; ')
        .find((d) => d.startsWith('connect-src'))!;
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', '');
    expect(connectSrc()).not.toContain('sentry');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://key@o1.ingest.sentry.example/1');
    expect(connectSrc()).toContain(' https://o1.ingest.sentry.example');
    expect(connectSrc()).not.toContain('key@');
    vi.unstubAllEnvs();
  });
});
