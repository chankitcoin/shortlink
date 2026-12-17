/**
 * `/:code` → API `/api/v1/r/:code` rewrite (temporary stand-in for the Cloudflare Worker,
 * see ARCHITECTURE §2). Kept free of Next imports so next.config.ts and tests can load it.
 *
 * Imported by relative path (not `@shortlink/shared`) because next.config.ts is loaded
 * before the workspace package is built.
 */
import { FORBIDDEN_ALIASES, RESERVED_ALIASES } from '../../../../packages/shared/src/reserved';

/**
 * Next's own error routes, which are valid alias shapes but must stay on the web app.
 * `app`, `auth`, `login`, `register`, `_next`, `api` are already in RESERVED_ALIASES;
 * static files (favicon.ico, robots.txt, ...) never match because `.` is not allowed.
 */
const WEB_ONLY_PATHS = ['404', '500'];

/** Every word that is a web route or a refused alias. Lower-case, regex-safe (a-z 0-9 _ -). */
export const SHORT_CODE_EXCLUDED: readonly string[] = [
  ...new Set<string>([...RESERVED_ALIASES, ...FORBIDDEN_ALIASES, ...WEB_ONLY_PATHS]),
].sort();

/**
 * Same shape as ALIAS_REGEX (which also covers the 7-char random code), but upper-case
 * letters are allowed because codes are case-insensitive and the API lower-cases them.
 * No `.` so static files (favicon.ico, mockServiceWorker.js, robots.txt) never match,
 * no `/` so nested paths (/_next/..., /app/links) never match.
 */
const CODE_CHARS = '[a-zA-Z0-9][a-zA-Z0-9_-]{1,30}[a-zA-Z0-9]';

/**
 * path-to-regexp param pattern. Next matches rewrites case-insensitively by default, so the
 * lookahead also blocks `/APP`, `/Login`, ... The words are spelled with both cases anyway,
 * so the rule still holds if someone sets `caseSensitive: true` on the route.
 */
function anyCase(word: string): string {
  return [...word].map((ch) => (/[a-z]/.test(ch) ? `[${ch}${ch.toUpperCase()}]` : ch)).join('');
}

export const SHORT_CODE_PATTERN = `(?!(?:${SHORT_CODE_EXCLUDED.map(anyCase).join('|')})$)${CODE_CHARS}`;

export const SHORT_CODE_SOURCE = `/:code(${SHORT_CODE_PATTERN})`;

/** Rewrite rule for next.config. External rewrites are proxied as-is: status, Location and query pass through. */
export function shortCodeRewrite(apiUrl: string) {
  return {
    source: SHORT_CODE_SOURCE,
    destination: `${apiUrl.replace(/\/$/, '')}/api/v1/r/:code`,
  };
}
