import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import nextConfig from '../next.config';
import { contentSecurityPolicy, securityHeaders, TURNSTILE_ORIGIN } from '@/lib/security-headers';

const directive = (csp: string, name: string) =>
  csp
    .split(';')
    .map((d) => d.trim())
    .find((d) => d.startsWith(`${name} `) || d === name);

describe('web security headers', () => {
  it('production CSP: no eval, no framing, no plugins, Turnstile allowed', () => {
    const csp = contentSecurityPolicy({ isProduction: true });
    expect(directive(csp, 'default-src')).toBe("default-src 'self'");
    expect(directive(csp, 'script-src')).not.toContain("'unsafe-eval'");
    expect(directive(csp, 'script-src')).toContain(TURNSTILE_ORIGIN);
    expect(directive(csp, 'frame-src')).toBe(`frame-src ${TURNSTILE_ORIGIN}`);
    expect(directive(csp, 'frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(directive(csp, 'object-src')).toBe("object-src 'none'");
    expect(directive(csp, 'base-uri')).toBe("base-uri 'self'");
    expect(directive(csp, 'form-action')).toBe("form-action 'self'");
    expect(directive(csp, 'connect-src')).toBe(`connect-src 'self' ${TURNSTILE_ORIGIN}`);
    expect(directive(csp, 'upgrade-insecure-requests')).toBeDefined();
    expect(csp).not.toMatch(/\*/);
  });

  it('dev CSP allows eval and the HMR socket, nothing more', () => {
    const csp = contentSecurityPolicy({ isProduction: false });
    expect(directive(csp, 'script-src')).toContain("'unsafe-eval'");
    expect(directive(csp, 'connect-src')).toBe(`connect-src 'self' ${TURNSTILE_ORIGIN} ws: wss:`);
    expect(directive(csp, 'upgrade-insecure-requests')).toBeUndefined();
  });

  it('a cross-origin API base is added to connect-src as an origin only', () => {
    const csp = contentSecurityPolicy({
      isProduction: true,
      apiBase: 'https://api.example.test/api/v1',
    });
    expect(directive(csp, 'connect-src')).toBe(
      `connect-src 'self' ${TURNSTILE_ORIGIN} https://api.example.test`,
    );
    for (const bad of ['/api/v1', 'javascript:alert(1)', 'not a url', undefined]) {
      expect(
        directive(contentSecurityPolicy({ isProduction: true, apiBase: bad }), 'connect-src'),
      ).toBe(`connect-src 'self' ${TURNSTILE_ORIGIN}`);
    }
  });

  it('the Sentry host is allowed only when a DSN is set, without its key', () => {
    const connect = (sentryDsn?: string) =>
      directive(contentSecurityPolicy({ isProduction: true, sentryDsn }), 'connect-src');
    expect(connect()).toBe(`connect-src 'self' ${TURNSTILE_ORIGIN}`);
    expect(connect('https://abc@o1.ingest.example/2')).toBe(
      `connect-src 'self' ${TURNSTILE_ORIGIN} https://o1.ingest.example`,
    );
  });

  it('HSTS only in production', () => {
    const keys = (p: boolean) => securityHeaders({ isProduction: p }).map((h) => h.key);
    expect(keys(true)).toContain('Strict-Transport-Security');
    expect(keys(false)).not.toContain('Strict-Transport-Security');
  });

  it('next.config applies the headers to every page but leaves the proxied API alone', async () => {
    const rules = await nextConfig.headers!();
    const source = new RegExp(`^${rules[0]!.source}$`);
    for (const page of ['/', '/login', '/app/links', '/auth/verify-email']) {
      expect(source.test(page)).toBe(true);
    }
    expect(source.test('/api/v1/links')).toBe(false);
    const byKey = Object.fromEntries(rules[0]!.headers.map((h) => [h.key, h.value]));
    expect(byKey['X-Frame-Options']).toBe('DENY');
    expect(byKey['X-Content-Type-Options']).toBe('nosniff');
    expect(byKey['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(byKey['Permissions-Policy']).toContain('camera=()');
    expect(byKey['Content-Security-Policy']).toContain("frame-ancestors 'none'");
  });

  it('SEC-EV-04 only /auth/* (tokens in the URL) sends no referrer at all', async () => {
    const rules = await nextConfig.headers!();
    // Next applies the rules in order; the last one that matches a path wins per header.
    const policy = (path: string) =>
      rules
        .filter((r) => getPathMatch(r.source)(path))
        .flatMap((r) => r.headers)
        .filter((h) => h.key === 'Referrer-Policy')
        .at(-1)?.value;
    for (const path of ['/auth/verify-email', '/auth/reset-password', '/auth/forgot-password']) {
      expect(policy(path)).toBe('no-referrer');
    }
    for (const path of ['/', '/login', '/app/links', '/authors']) {
      expect(policy(path)).toBe('strict-origin-when-cross-origin');
    }
  });
});
