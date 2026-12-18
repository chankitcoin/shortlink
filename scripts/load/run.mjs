// Load test runner for the redirect (docs/test-plan.md §5, docs/LOAD-TEST.md).
//   npm run load -- <smoke|L1|L2|L3|L4|L5|L6|L7> [--scale=0.1]
// Starts an isolated stack (in-memory MongoDB + Redis on random ports, the built API as a child
// process), seeds links, runs k6 and checks the extra criteria. It never reads MONGODB_URI/REDIS_URL
// from the environment, so it cannot touch another database.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import os from 'node:os';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { RedisMemoryServer } from 'redis-memory-server';
import { MongoClient } from 'mongodb';
import { Redis } from 'ioredis';
import { assertSafeUri } from '../assert-safe-uri.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const scenario = args.find((a) => !a.startsWith('--')) || 'smoke';
const flag = (n, d) => (args.find((a) => a.startsWith(`--${n}=`)) || `--${n}=${d}`).split('=')[1];
const scale = Number(flag('scale', 1));
const HOT = 100;
const COLD = 10000;
const code = (n) => `c${n.toString(36).padStart(6, '0')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
    s.on('error', rej);
  });

const k6 = spawnSync(join(ROOT, 'scripts/load/install-k6.sh'), { encoding: 'utf8' });
if (k6.status !== 0) throw new Error(`k6 install failed: ${k6.stderr}`);
const K6 = k6.stdout.trim().split('\n').pop();

// Building Redis from source takes minutes; reuse the copy `scripts/dev-services.sh` built.
const localRedis = join(ROOT, '.dev/redis-7.2.7/src/redis-server');
if (!process.env.REDISMS_SYSTEM_BINARY && existsSync(localRedis)) {
  process.env.REDISMS_SYSTEM_BINARY = localRedis;
}

// GitHub Actions only: use the job's service containers (LOAD_MONGODB_URI / LOAD_REDIS_URL).
// Everywhere else the stack is always in-memory servers started below.
const external =
  process.env.GITHUB_ACTIONS === 'true' &&
  process.env.LOAD_MONGODB_URI &&
  process.env.LOAD_REDIS_URL;
if (external && scenario === 'L7')
  throw new Error('L7 stops Redis, so it needs the in-memory stack');
const mongo = external ? null : await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } });
const redisPort = external ? 0 : await freePort();
let redis = external
  ? null
  : new RedisMemoryServer({ instance: { ip: '127.0.0.1', port: redisPort } });
await redis?.start();
const mongoUri = external ? process.env.LOAD_MONGODB_URI : `${mongo.getUri()}shortlink_load`;
const redisUrl = external ? process.env.LOAD_REDIS_URL : `redis://127.0.0.1:${redisPort}`;
assertSafeUri(mongoUri, 'MONGODB_URI');
assertSafeUri(redisUrl, 'REDIS_URL');

const loadAtStart = os.loadavg().map((x) => Math.round(x * 10) / 10);
const apiPort = await freePort();
const base = `http://127.0.0.1:${apiPort}`;
let api;
const cleanup = async () => {
  api?.kill('SIGTERM');
  await sleep(1500);
  api?.kill('SIGKILL');
  await Promise.allSettled([mongo?.stop(), redis?.stop()]);
};
process.on('SIGINT', async () => {
  await cleanup();
  process.exit(130);
});

try {
  // --- seed -----------------------------------------------------------------------------------
  const client = await MongoClient.connect(mongoUri);
  const db = client.db('shortlink_load');
  const userId = new (await import('mongodb')).ObjectId();
  const now = new Date();
  const docs = [];
  for (let i = 0; i < HOT + COLD; i++) {
    docs.push({
      userId,
      code: code(i),
      originalUrl: `https://example.com/target/${i}`,
      title: '',
      isActive: true,
      status: 'ok',
      clickCount: 0,
      safetyCheckPending: false,
      expiresAt: null,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      __v: 0,
    });
  }
  if (external)
    await db
      .collection('links')
      .drop()
      .catch(() => {}); // a fresh CI database has none
  await db.collection('links').insertMany(docs);

  // --- API --------------------------------------------------------------------------------------
  const secret = () => randomBytes(24).toString('hex');
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    // service containers listen on 27017/6379; the API guard only allows that inside CI
    ...(external ? { GITHUB_ACTIONS: 'true' } : {}),
    NODE_ENV: 'development',
    PORT: String(apiPort),
    MONGODB_URI: mongoUri,
    REDIS_URL: redisUrl,
    JWT_ACCESS_SECRET: secret(),
    REFRESH_TOKEN_SECRET: secret(),
    IP_HASH_SECRET: secret(),
    // L5 needs the real limit (300/min/IP); every other scenario comes from one IP, so it is off.
    REDIRECT_RATE_LIMIT: scenario === 'L5' ? '300' : '0',
  };
  api = spawn('node', ['apps/api/dist/main.js'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let apiLog = '';
  api.stdout.on('data', (d) => (apiLog += d));
  api.stderr.on('data', (d) => (apiLog += d));
  let lastProbe = 'no answer';
  for (let i = 0; ; i++) {
    if (i > 300)
      throw new Error(
        `API did not return 302 for the first seeded code (last: ${lastProbe}):\n${apiLog.slice(-1500)}`,
      );
    try {
      const r = await fetch(`${base}/api/v1/r/${code(0)}`, {
        redirect: 'manual',
        headers: { 'user-agent': 'readiness-probe-bot/1.0' },
      });
      lastProbe = String(r.status);
      if (r.status === 302) break;
    } catch (e) {
      lastProbe = e.message;
      // not up yet
    }
    await sleep(300);
  }
  // The API builds its indexes right after boot; wait until the unique code index exists.
  for (let i = 0; ; i++) {
    const indexes = await db.collection('links').indexes();
    if (indexes.some((x) => x.key?.code === 1)) break;
    if (i > 60) throw new Error('links.code index missing');
    await sleep(500);
  }
  const ctl = new Redis(redisUrl);
  // Cold caches for every scenario (L2: "flush Redis before"). Only our own keys: BullMQ keeps its
  // job schedulers in Redis and must not lose them.
  for (const pattern of ['link:*', 'rl:*']) {
    const keys = await ctl.keys(pattern);
    if (keys.length) await ctl.del(...keys);
  }
  const opBefore = (await db.admin().serverStatus()).opcounters;
  const clicksBefore = await db.collection('clicks').countDocuments();

  // --- k6 -------------------------------------------------------------------------------------
  mkdirSync(join(ROOT, 'load-results'), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const summaryPath = join(ROOT, 'load-results', `${scenario}-${stamp}.json`);
  const outageStart = 60 * scale;
  const outageEnd = 120 * scale;
  const k6Env = {
    SCENARIO: scenario,
    BASE_URL: base,
    HOT_CODES: String(HOT),
    COLD_CODES: String(COLD),
    DURATION_SCALE: String(scale),
    OUTAGE_START: String(outageStart),
    OUTAGE_END: String(outageEnd),
    SUMMARY_PATH: summaryPath,
  };
  // k6 does not read the process environment by default, so every value is passed with -e.
  const child = spawn(
    K6,
    [
      'run',
      '--quiet',
      ...Object.entries(k6Env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
      join(ROOT, 'load/redirect.js'),
    ],
    { env: { PATH: process.env.PATH, HOME: process.env.HOME }, stdio: 'inherit' },
  );
  const t0 = Date.now();
  const outage = { stoppedAt: null, startedAt: null };
  if (scenario === 'L7') {
    setTimeout(async () => {
      outage.stoppedAt = (Date.now() - t0) / 1000;
      await redis.stop();
    }, outageStart * 1000);
    setTimeout(async () => {
      redis = new RedisMemoryServer({ instance: { ip: '127.0.0.1', port: redisPort } });
      await redis.start();
      outage.startedAt = (Date.now() - t0) / 1000;
    }, outageEnd * 1000);
  }
  const k6Exit = await new Promise((r) => child.on('exit', r));
  const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
  const m = summary.metrics;
  const count = (n) => m[n]?.values?.count ?? 0;
  const lat = (name = 'http_req_duration') => {
    const v = m[name]?.values;
    return (
      v && { p50: v.med, p90: v['p(90)'], p95: v['p(95)'], p99: v['p(99)'], max: v.max, avg: v.avg }
    );
  };

  const report = {
    scenario,
    scale,
    when: new Date().toISOString(),
    env: {
      note: 'LOCAL numbers: k6, API (1 Node process), MongoDB and Redis share one machine. Not staging.',
      node: process.version,
      cpus: os.cpus().length,
      cpuModel: os.cpus()[0]?.model,
      memGB: Math.round(os.totalmem() / 1e9),
      loadAvgAtStart: loadAtStart,
      loadAvgAtEnd: os.loadavg().map((x) => Math.round(x * 10) / 10),
      k6: K6.split('/').slice(-2, -1)[0],
    },
    k6ExitCode: k6Exit, // 0 = thresholds passed, 99 = a threshold failed
    requests: count('http_reqs'),
    rps: m.http_reqs?.values?.rate,
    status: {
      302: count('redirects_302'),
      404: count('notfound_404'),
      429: count('limited_429'),
      '5xx_or_failed': count('unavailable_5xx'),
    },
    unexpectedStatusRate: m.unexpected_status?.values?.rate,
    droppedIterations: count('dropped_iterations'),
    latencyMs: lat(),
  };

  if (scenario === 'L3') {
    report.steps = [];
    for (let i = 0; i < 20; i++) {
      const k = `http_req_duration{step:s${String(i).padStart(2, '0')}}`;
      const l = lat(k);
      if (l)
        report.steps.push({
          step: i,
          targetRps: Math.round((500 * (i + 1)) / 20),
          p95: l.p95,
          p99: l.p99,
        });
    }
    const bad = report.steps.find((s) => s.p95 > 200);
    report.ceiling = bad
      ? `p95 > 200 ms from step ${bad.step} (~${bad.targetRps} RPS)`
      : 'p95 stayed under 200 ms up to 500 RPS';
  }
  if (scenario === 'L7') {
    report.outage = outage;
    report.phases = {};
    for (const p of ['before', 'outage', 'recovering', 'after']) {
      const l = lat(`http_req_duration{phase:${p}}`);
      report.phases[p] = l && {
        p50: l.p50,
        p95: l.p95,
        p99: l.p99,
        unexpectedRate: m[`unexpected_status{phase:${p}}`]?.values?.rate,
      };
    }
  }
  if (scenario === 'L6') {
    const opAfter = (await db.admin().serverStatus()).opcounters;
    report.mongoQueriesPerRequest = (opAfter.query - opBefore.query) / Math.max(1, report.requests);
  }
  if (scenario === 'L1' || scenario === 'L4') {
    // Click pipeline: every counted 302 must end up in `clicks` and in the sum of `clickCount`.
    const expected = report.status['302'];
    const deadline = Date.now() + 120_000;
    let stored = 0;
    let sum = 0;
    let waiting = -1;
    do {
      stored = (await db.collection('clicks').countDocuments()) - clicksBefore;
      const agg = await db
        .collection('links')
        .aggregate([{ $group: { _id: null, n: { $sum: '$clickCount' } } }])
        .toArray();
      sum = agg[0]?.n ?? 0;
      waiting =
        (await ctl.llen('bull:clicks:wait')) +
        (await ctl.llen('bull:clicks:active')) +
        (await ctl.zcard('bull:clicks:delayed'));
      if (stored === expected && sum === expected && waiting === 0) break;
      await sleep(2000);
    } while (Date.now() < deadline);
    report.clicks = {
      expected302: expected,
      storedInClicks: stored,
      sumClickCount: sum,
      queueBacklog: waiting,
      pass: stored === expected && sum === expected && waiting === 0,
    };
  }
  if (scenario === 'L5') {
    report.rateLimit = {
      pass: report.status['302'] === 300 && report.status['429'] >= 99,
      note: 'expect 300 x 302 then 429',
    };
  }
  report.apiWarnings = apiLog
    .split('\n')
    .filter((l) => /WARN|ERROR/.test(l))
    // eslint-disable-next-line no-control-regex
    .map((l) => l.replace(/\x1b\[[0-9;]*m/g, '').slice(0, 200))
    .slice(-8);
  writeFileSync(summaryPath.replace('.json', '.report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await ctl.quit();
  await client.close();
  await cleanup();
  process.exit(k6Exit === 0 ? 0 : 1);
} catch (e) {
  console.error(e);
  await cleanup();
  process.exit(2);
}
