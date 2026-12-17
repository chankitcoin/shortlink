// Guard: refuse to run tests/dev against the host OpenBot system databases.
// Allowed: in-memory servers on non-default ports, project-local services, GitHub CI service containers.
const DEFAULT_PORTS = { mongodb: '27017', 'mongodb+srv': '', redis: '6379', rediss: '6379' };
const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);

export function assertSafeUri(uri, label = 'URI') {
  if (!uri) return;
  const inCI = process.env.GITHUB_ACTIONS === 'true';
  let u;
  try {
    u = new URL(uri);
  } catch {
    fail(label, 'is not a valid URL');
  }
  const host = u.hostname.toLowerCase();
  const scheme = u.protocol.replace(':', '');
  const port = u.port || DEFAULT_PORTS[scheme] || '';
  if (/openbot/i.test(uri)) fail(label, 'mentions "openbot" (system database)');
  if (!inCI && LOCAL.has(host) && port === DEFAULT_PORTS[scheme] && port !== '') {
    fail(label, `points at default local port ${port}, reserved for the host system`);
  }
}

function fail(label, why) {
  console.error(`REFUSED: ${label} ${why}. Use \`npm run dev:stack\` ports instead.`);
  process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  assertSafeUri(process.env.MONGODB_URI, 'MONGODB_URI');
  assertSafeUri(process.env.REDIS_URL, 'REDIS_URL');
  console.log('URIs OK');
}
