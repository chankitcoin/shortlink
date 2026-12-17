/**
 * Alias rules (ARCHITECTURE §2, §9.3). Codes and aliases are case-insensitive and always stored lower-case.
 */

/** Paths used by the web app / API. Can never be a short code. */
export const RESERVED_ALIASES = [
  'app',
  'api',
  'login',
  'register',
  'dashboard',
  'settings',
  'admin',
  '_next',
  'static',
  'r',
  'health',
  'auth',
  'me',
  'links',
  'stats',
  'docs',
  'assets',
  'public',
  'about',
  'terms',
  'privacy',
  'status',
  // Next's error pages; valid alias shapes, so refuse them or /404 would hit the /:code rewrite.
  '404',
  '500',
] as const;

/**
 * Words that are not paths but are refused as aliases because they are commonly
 * used to make phishing links look official. Proposal, extend via PR.
 */
export const FORBIDDEN_ALIASES = [
  'signin',
  'signup',
  'logout',
  'password',
  'reset-password',
  'verify',
  'account',
  'support',
  'security',
  'billing',
  'help',
  'official',
  'shortlink',
  'macdev',
  'www',
  'mail',
  'webmail',
  'root',
  'administrator',
  'oauth',
  'callback',
  'payment',
  'wallet',
] as const;

/** Random code: base36 (a-z0-9), 7 chars. Retry at most 5 times on collision. */
export const CODE_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
export const CODE_LENGTH = 7;
export const CODE_MAX_RETRIES = 5;
export const RANDOM_CODE_REGEX = /^[a-z0-9]{7}$/;

/** Alias: 3-32 chars of a-z 0-9 _ -, must not start or end with `_` or `-`. */
export const ALIAS_REGEX = /^[a-z0-9][a-z0-9_-]{1,30}[a-z0-9]$/;

const blocked: ReadonlySet<string> = new Set<string>([...RESERVED_ALIASES, ...FORBIDDEN_ALIASES]);

export function normalizeCode(code: string): string {
  return code.trim().toLowerCase();
}

export function isReservedAlias(alias: string): boolean {
  return blocked.has(normalizeCode(alias));
}

/** Format + reserved check for a user-chosen alias (after lower-casing). */
export function isValidAlias(alias: string): boolean {
  const a = normalizeCode(alias);
  return ALIAS_REGEX.test(a) && !blocked.has(a);
}
