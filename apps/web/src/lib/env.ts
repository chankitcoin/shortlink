/** Public runtime settings. Only NEXT_PUBLIC_* values reach the browser. */

/**
 * Same-origin by default: Next rewrites /api/v1/* to the API (see next.config.ts).
 * `||`, not `??`: the env files set it to an empty value, which means "default" too.
 */
export const API_BASE = (process.env.NEXT_PUBLIC_API_BASE || '/api/v1').replace(/\/$/, '');

export const API_MOCKING = process.env.NEXT_PUBLIC_API_MOCKING === 'enabled';

/** Trying the app on its own machine without keys: pairs with LOCAL_ONLY_MODE of the API. */
export const LOCAL_ONLY_MODE = process.env.NEXT_PUBLIC_LOCAL_ONLY_MODE === 'true';

/** Cloudflare's public "always passes" test sitekey. Used only outside production builds. */
export const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA';

export const TURNSTILE_SITE_KEY =
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ||
  (process.env.NODE_ENV === 'production' ? '' : TURNSTILE_TEST_SITE_KEY);
