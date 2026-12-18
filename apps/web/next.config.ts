import type { NextConfig } from 'next';
import { securityHeaders } from './src/lib/security-headers';
import { shortCodeRewrite } from './src/lib/short-code-route';

/** API_URL (server only), e.g. http://localhost:4000 — proxies /api/v1/* to NestJS in dev/prod. */
const apiUrl = process.env.API_URL;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // E2E runs its own dev server in a separate folder so it never clashes with `next build`.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  transpilePackages: ['@shortlink/shared'],
  // Lint runs from the repo root (eslint.config.mjs) in CI.
  eslint: { ignoreDuringBuilds: true },
  webpack(config, { isServer }) {
    // MSW's browser worker has no Node build; the mock only ever starts in the browser.
    if (isServer) config.resolve.alias = { ...config.resolve.alias, 'msw/browser': false };
    return config;
  },
  async headers() {
    const headers = securityHeaders({
      isProduction: process.env.NODE_ENV === 'production',
      apiBase: process.env.NEXT_PUBLIC_API_BASE,
      sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      localOnly: process.env.NEXT_PUBLIC_LOCAL_ONLY_MODE === 'true',
    });
    // /api/v1/* is proxied to NestJS, which sends its own stricter API headers.
    return [
      { source: '/((?!api/).*)', headers },
      // Mailed links put a token in the URL here: it must not reach any log through Referer.
      {
        source: '/auth/:path*',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
    ];
  },
  async rewrites() {
    if (!apiUrl) return [];
    // Plain array = "afterFiles": pages and public/ files always win before these run.
    return [
      { source: '/api/v1/:path*', destination: `${apiUrl}/api/v1/:path*` },
      // Short links (/abc1234, /my-alias) -> API redirect. Temporary until the Cloudflare Worker
      // decision; the API's 301/302/404/410 and Location come back unchanged.
      shortCodeRewrite(apiUrl),
    ];
  },
};

export default nextConfig;
