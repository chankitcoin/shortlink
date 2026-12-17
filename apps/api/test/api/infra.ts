/**
 * Throwaway MongoDB + Redis for API tests (test-plan §0, ARCHITECTURE §9.9).
 *
 * - MongoDB: always a private mongodb-memory-server replica set (1 node, random port), never MONGODB_URI.
 * - Redis: redis-memory-server locally; in GitHub Actions the workflow's service container (REDIS_URL).
 * - Both URIs pass a guard before anything connects. The OpenBot system MongoDB (local port 27017) is refused.
 */
import net from 'node:net';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { RedisMemoryServer } from 'redis-memory-server';

const inCI = () => process.env.GITHUB_ACTIONS === 'true';
const LOCAL = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function assertTestMongoUri(uri: string): void {
  const url = new URL(uri);
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (/openbot/i.test(uri)) throw new Error('test Mongo URI mentions "openbot"');
  if (!LOCAL.has(url.hostname) || url.port === '' || url.port === '27017') {
    throw new Error(`refusing test Mongo at ${url.hostname}:${url.port || 27017}`);
  }
  if (!dbName.startsWith('shortlink_test')) {
    throw new Error(`test database name must start with "shortlink_test", got "${dbName}"`);
  }
}

export function assertTestRedisUrl(url: string): void {
  const u = new URL(url);
  if (!LOCAL.has(u.hostname)) throw new Error(`refusing test Redis at ${u.hostname}`);
  if (!inCI() && (u.port === '' || u.port === '6379')) {
    throw new Error(
      'refusing local Redis on 6379 outside CI; tests start their own redis-memory-server',
    );
  }
}

/** Minimal RESP client so the tests do not depend on the Redis library the API picks. */
export function redisCmd(url: string, args: string[], timeoutMs = 3000): Promise<string> {
  const { hostname, port } = new URL(url);
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: hostname, port: Number(port || 6379) });
    let buf = '';
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error('redis timeout'));
    }, timeoutMs);
    sock.on('connect', () => {
      sock.write(
        `*${args.length}\r\n` + args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join(''),
      );
    });
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      if (buf.endsWith('\r\n')) {
        clearTimeout(timer);
        sock.end();
        if (buf.startsWith('-')) reject(new Error(buf.trim()));
        else resolve(buf);
      }
    });
    sock.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

export interface Infra {
  mongoUri: string;
  redisUrl: string;
  stopRedis(): Promise<void>;
  stop(): Promise<void>;
}

export interface InfraOptions {
  dbName?: string;
  /** Always start a private redis-memory-server, also in CI (needed when a test stops Redis). */
  ownRedis?: boolean;
}

export async function startInfra(opts: InfraOptions = {}): Promise<Infra> {
  const dbName = opts.dbName ?? 'shortlink_test_api';
  const mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' },
  });
  const mongoUri = mongo.getUri(dbName);
  assertTestMongoUri(mongoUri);

  let redisServer: RedisMemoryServer | null = null;
  let redisUrl: string;
  if (inCI() && process.env.REDIS_URL && !opts.ownRedis) {
    redisUrl = process.env.REDIS_URL;
  } else {
    redisServer = new RedisMemoryServer({ instance: { ip: '127.0.0.1' } });
    await redisServer.start();
    redisUrl = `redis://${await redisServer.getIp()}:${await redisServer.getPort()}`;
  }
  assertTestRedisUrl(redisUrl);
  await redisCmd(redisUrl, ['FLUSHALL']);

  let redisStopped = false;
  return {
    mongoUri,
    redisUrl,
    async stopRedis() {
      if (redisStopped) return;
      if (!redisServer) throw new Error('stopRedis() needs startInfra({ ownRedis: true })');
      redisStopped = true;
      await redisServer.stop();
    },
    async stop() {
      await Promise.allSettled([
        mongo.stop(),
        redisServer && !redisStopped ? redisServer.stop() : Promise.resolve(),
      ]);
    },
  };
}
