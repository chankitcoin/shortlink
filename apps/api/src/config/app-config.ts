/**
 * Typed configuration read once from the environment (ARCHITECTURE §7).
 * Secrets come only from env; nothing here has a real secret default.
 */
export const APP_CONFIG = Symbol('APP_CONFIG');

/** Cloudflare's public "always passes" Turnstile test secret. Dev only, never production. */
export const TURNSTILE_TEST_SECRET_PASS = '1x0000000000000000000000000000000AA';
/** Cloudflare's public "always fails" Turnstile test secret. */
export const TURNSTILE_TEST_SECRET_FAIL = '2x0000000000000000000000000000000AA';

export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  appUrl: string;
  apiUrl: string;
  /** Host of short links (self-reference check, shortUrl). */
  shortHost: string;
  jwtAccessSecret: string;
  refreshTokenSecret: string;
  ipHashSecret: string;
  turnstileSecret: string;
  mailProvider: 'console' | 'memory';
  /** Google Safe Browsing v4 key. null (dev/test only) = no real lookup, every URL counts as safe. */
  safeBrowsingApiKey: string | null;
  /** Extra blocked domains (subdomains included), from URL_BLOCKLIST, normalised to ASCII lower-case. */
  urlBlocklist: string[];
  /** Express `trust proxy` value. false = use the socket address (no X-Forwarded-For). */
  trustProxy: boolean | number | string;
}

export class ConfigError extends Error {}

const MIN_SECRET_LENGTH = 32;

function secret(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v || v.length < MIN_SECRET_LENGTH) {
    throw new ConfigError(`${name} must be set (at least ${MIN_SECRET_LENGTH} characters)`);
  }
  return v;
}

function url(env: NodeJS.ProcessEnv, name: string, fallback: string, prod: boolean): string {
  const v = env[name] || (prod ? '' : fallback);
  if (!v) throw new ConfigError(`${name} must be set in production`);
  try {
    return new URL(v).origin;
  } catch {
    throw new ConfigError(`${name} is not a valid URL`);
  }
}

function trustProxy(raw: string | undefined): AppConfig['trustProxy'] {
  if (!raw || raw === 'false') return false;
  if (raw === 'true') return true;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw; // e.g. "loopback" or a CIDR list
}

/** "Bad.test, .evil.test., xn--..." → ['bad.test', 'evil.test', ...]. Invalid entries fail the boot. */
export function parseBlocklist(raw: string | undefined): string[] {
  if (!raw) return [];
  const out = new Set<string>();
  for (const part of raw.split(',')) {
    const entry = part.trim().replace(/^\.+|\.+$/g, '');
    if (!entry) continue;
    let host = '';
    if (!/[/\\:@?#\s]/.test(entry)) {
      try {
        host = new URL(`http://${entry}`).hostname;
      } catch {
        host = '';
      }
    }
    if (!host || !host.includes('.')) {
      throw new ConfigError(`URL_BLOCKLIST entry "${entry}" is not a domain`);
    }
    out.add(host);
  }
  return [...out];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';

  const turnstileSecret = env.TURNSTILE_SECRET || (isProduction ? '' : TURNSTILE_TEST_SECRET_PASS);
  if (!turnstileSecret) throw new ConfigError('TURNSTILE_SECRET must be set in production');
  if (
    isProduction &&
    [TURNSTILE_TEST_SECRET_PASS, TURNSTILE_TEST_SECRET_FAIL].includes(turnstileSecret)
  ) {
    throw new ConfigError(
      'TURNSTILE_SECRET is a Cloudflare test key; refusing to start in production',
    );
  }

  const mailProvider = (env.MAIL_PROVIDER || (isProduction ? '' : 'console')) as
    AppConfig['mailProvider'] | '';
  if (!mailProvider) {
    throw new ConfigError('MAIL_PROVIDER must be set in production (no provider approved yet)');
  }
  if (!['console', 'memory'].includes(mailProvider)) {
    throw new ConfigError(`MAIL_PROVIDER "${mailProvider}" is not supported`);
  }
  if (isProduction && mailProvider !== 'console') {
    throw new ConfigError('MAIL_PROVIDER=memory is for tests only');
  }

  const safeBrowsingApiKey = env.SAFE_BROWSING_API_KEY || null;
  if (isProduction && !safeBrowsingApiKey) {
    throw new ConfigError('SAFE_BROWSING_API_KEY must be set in production');
  }

  const appUrl = url(env, 'APP_URL', 'http://localhost:3000', isProduction);
  const apiUrl = url(env, 'API_URL', 'http://localhost:4000', isProduction);

  return {
    nodeEnv,
    isProduction,
    port: Number(env.PORT || 4000),
    appUrl,
    apiUrl,
    shortHost: new URL(appUrl).hostname,
    jwtAccessSecret: secret(env, 'JWT_ACCESS_SECRET'),
    refreshTokenSecret: secret(env, 'REFRESH_TOKEN_SECRET'),
    ipHashSecret: secret(env, 'IP_HASH_SECRET'),
    turnstileSecret,
    mailProvider,
    safeBrowsingApiKey,
    urlBlocklist: parseBlocklist(env.URL_BLOCKLIST),
    trustProxy: trustProxy(env.TRUST_PROXY),
  };
}
