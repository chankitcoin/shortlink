/**
 * Guard for scripts (seed etc.): refuse obviously wrong targets.
 * The OpenBot system MongoDB on the shared machine must never be touched (PLAN §2, §7, ARCHITECTURE §9.9).
 * Same rules as scripts/assert-safe-uri.mjs, plus: the database name must start with "shortlink".
 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);

export function assertProjectMongoUri(uri: string | undefined): string {
  if (!uri) throw new Error('MONGODB_URI is not set');
  if (/openbot/i.test(uri)) throw new Error('MONGODB_URI mentions "openbot" (system database)');

  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    throw new Error('MONGODB_URI is not a valid URL');
  }
  const inCI = process.env.GITHUB_ACTIONS === 'true';
  const port = url.port || (url.protocol === 'mongodb:' ? '27017' : '');
  if (!inCI && LOCAL_HOSTS.has(url.hostname.toLowerCase()) && port === '27017') {
    throw new Error(
      'MONGODB_URI points at local port 27017, reserved for the host system; use `npm run dev:stack`',
    );
  }

  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!dbName.startsWith('shortlink')) {
    throw new Error(
      'MONGODB_URI must include a database name starting with "shortlink" (e.g. .../shortlink_dev)',
    );
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('refusing to run against NODE_ENV=production');
  }
  return uri;
}

/**
 * Runtime guard for REDIS_URL outside production: never the host's default Redis (6379 on
 * localhost) or anything mentioning "openbot". CI service containers are allowed.
 */
export function assertProjectRedisUri(uri: string): string {
  if (process.env.NODE_ENV === 'production') return uri;
  if (/openbot/i.test(uri)) throw new Error('REDIS_URL mentions "openbot" (system service)');
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    throw new Error('REDIS_URL is not a valid URL');
  }
  const inCI = process.env.GITHUB_ACTIONS === 'true';
  const port = url.port || '6379';
  if (!inCI && LOCAL_HOSTS.has(url.hostname.toLowerCase()) && port === '6379') {
    throw new Error(
      'REDIS_URL points at local port 6379, reserved for the host system; use `npm run dev:stack`',
    );
  }
  return uri;
}
