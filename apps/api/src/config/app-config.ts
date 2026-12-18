import { isIP } from 'node:net';
import { normalizeDomain } from '../common/domain';
import { loadSmtpConfig, SmtpConfig } from '../mail/smtp-config';
import { ConfigError } from './config-error';
import { envInt } from './env-number';

export { ConfigError };

/**
 * Typed configuration read once from the environment (ARCHITECTURE §7).
 * Secrets come only from env; nothing here has a real secret default.
 */
export const APP_CONFIG = Symbol('APP_CONFIG');

/** Cloudflare's public "always passes" Turnstile test secret. Dev only, never production. */
export const TURNSTILE_TEST_SECRET_PASS = '1x0000000000000000000000000000000AA';
/** Cloudflare's public "always fails" Turnstile test secret. */
export const TURNSTILE_TEST_SECRET_FAIL = '2x0000000000000000000000000000000AA';
/** All of Cloudflare's public test secrets; the last one always answers "token already spent". */
export const TURNSTILE_TEST_SECRETS: readonly string[] = [
  TURNSTILE_TEST_SECRET_PASS,
  TURNSTILE_TEST_SECRET_FAIL,
  '3x0000000000000000000000000000000AA',
];

export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  /** Address to listen on. undefined = every network interface (the default outside production). */
  host?: string;
  appUrl: string;
  apiUrl: string;
  /** Host of short links (self-reference check, shortUrl). */
  shortHost: string;
  jwtAccessSecret: string;
  refreshTokenSecret: string;
  ipHashSecret: string;
  turnstileSecret: string;
  mailProvider: 'console' | 'memory' | 'smtp';
  /** Set only when mailProvider is 'smtp'. */
  smtp: SmtpConfig | null;
  /** Google Safe Browsing v4 key. null (dev/test only) = no real lookup, every URL counts as safe. */
  safeBrowsingApiKey: string | null;
  /** Extra blocked domains (subdomains included), from URL_BLOCKLIST, normalised to ASCII lower-case. */
  urlBlocklist: string[];
  /** Express `trust proxy` value. false = use the socket address (no X-Forwarded-For). */
  trustProxy: boolean | number | string;
}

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
  let parsed: URL;
  try {
    parsed = new URL(v);
  } catch {
    throw new ConfigError(`${name} is not a valid URL`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ConfigError(`${name} must be an http(s) URL`);
  }
  return parsed.origin;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** APP_URL carries login cookies and password-reset links, so plain http is for this machine only. */
function requireHttps(name: string, origin: string): void {
  const u = new URL(origin);
  if (u.protocol !== 'https:' && !LOOPBACK_HOSTS.has(u.hostname)) {
    throw new ConfigError(`${name} must use https in production`);
  }
}

/**
 * Production listens on this machine only, so the one way in is our own web server: nobody can call
 * the API directly with an X-Forwarded-For of their choice. Anything wider must be asked for.
 */
function listenHost(raw: string | undefined, prod: boolean): string | undefined {
  if (!raw) return prod ? '127.0.0.1' : undefined;
  if (raw !== 'localhost' && !isIP(raw)) {
    throw new ConfigError('API_HOST must be an IP address to listen on (e.g. 127.0.0.1)');
  }
  return raw;
}

function trustProxy(raw: string | undefined, prod: boolean): AppConfig['trustProxy'] {
  if (!raw || raw === 'false') return false;
  if (raw === 'true') {
    // Express then believes the left-most X-Forwarded-For, which any client can write: a new
    // "IP" per request gets around every per-IP rate limit.
    if (prod) {
      throw new ConfigError(
        'TRUST_PROXY=true trusts any X-Forwarded-For; set the number of our own proxies instead',
      );
    }
    return true;
  }
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw; // e.g. "loopback" or a CIDR list
}

/** "Bad.test, .evil.test., xn--..." → ['bad.test', 'evil.test', ...]. Invalid entries fail the boot. */
export function parseBlocklist(raw: string | undefined): string[] {
  if (!raw) return [];
  const out = new Set<string>();
  for (const part of raw.split(',')) {
    if (!part.trim().replace(/^\.+|\.+$/g, '')) continue;
    const host = normalizeDomain(part);
    if (!host) throw new ConfigError(`URL_BLOCKLIST entry "${part.trim()}" is not a domain`);
    out.add(host);
  }
  return [...out];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';

  const turnstileSecret = env.TURNSTILE_SECRET || (isProduction ? '' : TURNSTILE_TEST_SECRET_PASS);
  if (!turnstileSecret) throw new ConfigError('TURNSTILE_SECRET must be set in production');
  if (isProduction && TURNSTILE_TEST_SECRETS.includes(turnstileSecret)) {
    throw new ConfigError(
      'TURNSTILE_SECRET is a Cloudflare test key; refusing to start in production',
    );
  }

  const mailProvider = (env.MAIL_PROVIDER || (isProduction ? '' : 'console')) as
    AppConfig['mailProvider'] | '';
  if (!mailProvider) {
    throw new ConfigError('MAIL_PROVIDER must be set in production');
  }
  if (!['console', 'memory', 'smtp'].includes(mailProvider)) {
    throw new ConfigError(`MAIL_PROVIDER "${mailProvider}" is not supported`);
  }
  if (isProduction && mailProvider === 'memory') {
    throw new ConfigError('MAIL_PROVIDER=memory is for tests only');
  }

  const safeBrowsingApiKey = env.SAFE_BROWSING_API_KEY || null;
  if (isProduction && !safeBrowsingApiKey) {
    throw new ConfigError('SAFE_BROWSING_API_KEY must be set in production');
  }

  const appUrl = url(env, 'APP_URL', 'http://localhost:3000', isProduction);
  const apiUrl = url(env, 'API_URL', 'http://localhost:4000', isProduction);
  if (isProduction) requireHttps('APP_URL', appUrl);

  const jwtAccessSecret = secret(env, 'JWT_ACCESS_SECRET');
  const refreshTokenSecret = secret(env, 'REFRESH_TOKEN_SECRET');
  const ipHashSecret = secret(env, 'IP_HASH_SECRET');
  if (isProduction && new Set([jwtAccessSecret, refreshTokenSecret, ipHashSecret]).size < 3) {
    throw new ConfigError(
      'JWT_ACCESS_SECRET, REFRESH_TOKEN_SECRET and IP_HASH_SECRET must all be different',
    );
  }

  return {
    nodeEnv,
    isProduction,
    port: envInt('PORT', 4000, { min: 0, max: 65_535 }, env),
    host: listenHost(env.API_HOST, isProduction),
    appUrl,
    apiUrl,
    shortHost: new URL(appUrl).hostname,
    jwtAccessSecret,
    refreshTokenSecret,
    ipHashSecret,
    turnstileSecret,
    mailProvider,
    smtp: mailProvider === 'smtp' ? loadSmtpConfig(env) : null,
    safeBrowsingApiKey,
    urlBlocklist: parseBlocklist(env.URL_BLOCKLIST),
    trustProxy: trustProxy(env.TRUST_PROXY, isProduction),
  };
}
