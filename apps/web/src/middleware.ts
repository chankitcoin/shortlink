import { NextResponse, type NextRequest } from 'next/server';
import { contentSecurityPolicy } from '@/lib/security-headers';

/**
 * Gives every web page a CSP with a fresh nonce, so an injected inline script does not run.
 * Next reads the nonce from the request's CSP header and puts it on its own scripts.
 */
export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = contentSecurityPolicy({
    isProduction: process.env.NODE_ENV === 'production',
    apiBase: process.env.NEXT_PUBLIC_API_BASE,
    sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    localOnly: process.env.NEXT_PUBLIC_LOCAL_ONLY_MODE === 'true',
    nonce,
  });
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

/**
 * Pages only, listed one by one: short links (`/:code`), `/api` and static files must never pay
 * for this. A new page outside these folders must be added here (test/middleware.test.ts checks);
 * the 404 page is not covered and keeps the policy from next.config.ts.
 */
export const config = {
  matcher: ['/', '/login', '/register', '/privacy', '/terms', '/auth/:path*', '/app/:path*'],
};
