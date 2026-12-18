// Load test of the links search: GET /api/v1/links?q=... for ONE user with many links.
//   node scripts/load/search.mjs [--links=50000] [--scale=1]
// Same isolation as run.mjs: in-memory MongoDB + Redis on random ports, the built API as a child.
import { spawn, spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { RedisMemoryServer } from 'redis-memory-server';
import { MongoClient, ObjectId } from 'mongodb';
import { assertSafeUri } from '../assert-safe-uri.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const flag = (n, d) => (args.find((a) => a.startsWith(`--${n}=`)) || `--${n}=${d}`).split('=')[1];
const N = Number(flag('links', 50000));
const scale = Number(flag('scale', 1));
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
const localRedis = join(ROOT, '.dev/redis-7.2.7/src/redis-server');
if (!process.env.REDISMS_SYSTEM_BINARY && existsSync(localRedis)) {
  process.env.REDISMS_SYSTEM_BINARY = localRedis;
}

const mongo = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } });
const redisPort = await freePort();
const redis = new RedisMemoryServer({ instance: { ip: '127.0.0.1', port: redisPort } });
await redis.start();
const mongoUri = `${mongo.getUri()}shortlink_load`;
const redisUrl = `redis://127.0.0.1:${redisPort}`;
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
  await Promise.allSettled([mongo.stop(), redis.stop()]);
};

try {
  const client = await MongoClient.connect(mongoUri);
  const db = client.db('shortlink_load');
  const userId = new ObjectId();
  const now = new Date();
  await db.collection('users').insertOne({
    _id: userId,
    email: 'load@example.test',
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });

  const en = [
    'Weekly newsletter',
    'Docs page',
    'Pricing table',
    'Team photo',
    'Release notes',
    'Blog post',
  ];
  const th = ['ข่าวประจำสัปดาห์', 'หน้าเอกสาร', 'ตารางราคา', 'รูปทีมงาน'];
  const docs = [];
  for (let i = 0; i < N; i++) {
    let title;
    if (i % 50 === 0) title = i % 100 === 0 ? `Summer promo banner ${i}` : `โปรโมชั่นหน้าร้อน ${i}`;
    else if (i % 10000 === 7)
      title = `Zebra crossing ${i}`; // 5 per 50,000
    else title = i % 3 === 0 ? `${th[i % th.length]} ${i}` : `${en[i % en.length]} ${i}`;
    docs.push({
      userId,
      code: i === 12345 ? 'my-launch-2026' : `s${i.toString(36).padStart(6, '0')}`,
      originalUrl: `https://example.com/page/${i}?utm_source=load`,
      title,
      isActive: true,
      status: 'ok',
      clickCount: 0,
      safetyCheckPending: false,
      expiresAt: null,
      deletedAt: null,
      createdAt: new Date(now.getTime() - i * 1000),
      updatedAt: now,
      __v: 0,
    });
  }
  for (let i = 0; i < docs.length; i += 10000)
    await db.collection('links').insertMany(docs.slice(i, i + 10000));

  const jwtSecret = randomBytes(24).toString('hex');
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: userId.toHexString(), typ: 'access', iss: 'shortlink-api', aud: 'shortlink', iat, exp: iat + 7200 })}`;
  const token = `${head}.${createHmac('sha256', jwtSecret).update(head).digest('base64url')}`;

  api = spawn('node', ['apps/api/dist/main.js'], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'development',
      PORT: String(apiPort),
      MONGODB_URI: mongoUri,
      REDIS_URL: redisUrl,
      JWT_ACCESS_SECRET: jwtSecret,
      REFRESH_TOKEN_SECRET: randomBytes(24).toString('hex'),
      IP_HASH_SECRET: randomBytes(24).toString('hex'),
      REDIRECT_RATE_LIMIT: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let apiLog = '';
  api.stdout.on('data', (d) => (apiLog += d));
  api.stderr.on('data', (d) => (apiLog += d));
  const get = (q) =>
    fetch(`${base}/api/v1/links?limit=20${q ? `&q=${encodeURIComponent(q)}` : ''}`, {
      headers: { authorization: `Bearer ${token}` },
    });
  let last = 'no response';
  for (let i = 0; ; i++) {
    if (i > 150) throw new Error(`API did not answer 200 (last: ${last}):\n${apiLog.slice(-1500)}`);
    try {
      const r = await get('');
      last = `${r.status} ${(await r.text()).slice(0, 200)}`;
      if (r.status === 200) break;
    } catch {
      // not up yet
    }
    await sleep(300);
  }

  // What each query matches (also proves the seed and the token work).
  const matches = {};
  for (const q of [
    '',
    'promo',
    'zebra',
    'qwertyuiop',
    'launch',
    'โปรโมชั่น',
    'ไม่มีคำนี้',
    'promo summer',
  ]) {
    const r = await get(q);
    const j = await r.json();
    matches[q || '(none)'] = { status: r.status, total: j.total ?? j.data?.total ?? null };
  }

  // Documents Mongo reads for a search that matches nothing.
  const explain = await db
    .collection('links')
    .find({
      userId,
      deletedAt: null,
      $and: [
        {
          $or: ['code', 'title', 'originalUrl'].map((f) => ({
            [f]: { $regex: 'qwertyuiop', $options: 'i' },
          })),
        },
      ],
    })
    .sort({ createdAt: -1, _id: -1 })
    .limit(20)
    .explain('executionStats');
  const es = explain.executionStats;

  mkdirSync(join(ROOT, 'load-results'), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const summaryPath = join(ROOT, 'load-results', `search-${stamp}.json`);
  const k6Env = {
    BASE_URL: base,
    TOKEN: token,
    SINGLE_SECONDS: String(Math.max(5, Math.round(30 * scale))),
    MIXED_SECONDS: String(Math.max(10, Math.round(60 * scale))),
    SUMMARY_PATH: summaryPath,
  };
  const child = spawn(
    K6,
    [
      'run',
      '--quiet',
      ...Object.entries(k6Env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
      join(ROOT, 'load/links-search.js'),
    ],
    { env: { PATH: process.env.PATH, HOME: process.env.HOME }, stdio: 'inherit' },
  );
  await new Promise((r) => child.on('exit', r));
  const m = JSON.parse(readFileSync(summaryPath, 'utf8')).metrics;
  const lat = (k) => {
    const v = m[k]?.values;
    return v && { n: undefined, p50: v.med, p95: v['p(95)'], p99: v['p(99)'], max: v.max };
  };
  const perQuery = {};
  for (const n of [
    'none',
    'common',
    'rare',
    'notfound',
    'alias',
    'thai',
    'thaiNotFound',
    'twoWords',
  ])
    perQuery[n] = lat(`http_req_duration{query:${n}}`);
  const report = {
    scenario: 'links-search',
    when: new Date().toISOString(),
    links: N,
    env: {
      note: 'LOCAL numbers: k6, API (1 Node process), MongoDB and Redis share one machine. Not staging. Mongo is an in-memory test server.',
      cpus: os.cpus().length,
      loadAvgAtStart: loadAtStart,
      loadAvgAtEnd: os.loadavg().map((x) => Math.round(x * 10) / 10),
    },
    matches,
    notFoundExplain: {
      docsExamined: es.totalDocsExamined,
      keysExamined: es.totalKeysExamined,
      executionTimeMs: es.executionTimeMillis,
      stage:
        explain.queryPlanner.winningPlan.stage ??
        explain.queryPlanner.winningPlan.inputStage?.stage,
    },
    requests: m.http_reqs?.values?.count,
    badStatus: m.bad_status?.values?.count ?? 0,
    perQuery,
    mixed20rps: lat('http_req_duration{scenario:mixed}'),
    apiWarnings: apiLog
      .split('\n')
      .filter((l) => /WARN|ERROR/.test(l))
      .slice(-5)
      .map((l) => l.slice(0, 200)),
  };
  writeFileSync(summaryPath.replace('.json', '.report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await client.close();
  await cleanup();
  process.exit(0);
} catch (e) {
  console.error(e);
  await cleanup();
  process.exit(2);
}
