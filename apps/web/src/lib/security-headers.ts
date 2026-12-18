/**
 * Security headers for every page the web app serves (next.config.ts `headers()`; the CSP of
 * real pages is replaced by the nonce version in src/middleware.ts).
 * Kept free of Next imports so unit tests can check the policy directly.
 *
 * Next.js and next-themes need inline scripts. Pages allow them by nonce. Only responses without
 * middleware (the 404 page, static files) fall back to 'unsafe-inline'.
 */
export interface SecurityHeaderOptions {
  isProduction: boolean;
  /** NEXT_PUBLIC_API_BASE when it points to another origin (default is same-origin /api/v1). */
  apiBase?: string;
  /** Per-request value that inline scripts must carry. */
  nonce?: string;
  /** NEXT_PUBLIC_SENTRY_DSN. Its host is allowed only when error reporting is switched on. */
  sentryDsn?: string;
  /** Local-only mode runs on plain http://127.0.0.1, which must not be upgraded to https. */
  localOnly?: boolean;
}

/** Cloudflare Turnstile loads its script and an iframe from here. */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

function originOf(url: string | undefined): string | null {
  if (!url || url.startsWith('/')) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

export function contentSecurityPolicy({
  isProduction,
  apiBase,
  nonce,
  sentryDsn,
  localOnly,
}: SecurityHeaderOptions): string {
  const sentry = originOf(sentryDsn);
  const api = originOf(apiBase);
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': [
      "'self'",
      nonce ? `'nonce-${nonce}'` : "'unsafe-inline'",
      TURNSTILE_ORIGIN,
      // React Refresh in `next dev` evaluates code; never in production.
      ...(isProduction ? [] : ["'unsafe-eval'"]),
    ],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'"],
    // Turnstile here too: a service worker (MSW in dev/E2E) fetches its script with connect-src.
    'connect-src': [
      "'self'",
      TURNSTILE_ORIGIN,
      ...(api ? [api] : []),
      ...(sentry ? [sentry] : []),
      ...(isProduction ? [] : ['ws:', 'wss:']),
    ],
    'frame-src': [TURNSTILE_ORIGIN],
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  };
  const parts = Object.entries(directives).map(([k, v]) => `${k} ${v.join(' ')}`);
  if (isProduction && !localOnly) parts.push('upgrade-insecure-requests');
  return parts.join('; ');
}

export function securityHeaders(opts: SecurityHeaderOptions): { key: string; value: string }[] {
  const headers = [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(opts) },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    {
      key: 'Permissions-Policy',
      value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
    },
  ];
  // HSTS only in production: on localhost it would pin http dev servers to https.
  if (opts.isProduction) {
    headers.push({
      key: 'Strict-Transport-Security',
      value: 'max-age=15552000; includeSubDomains',
    });
  }
  return headers;
}
