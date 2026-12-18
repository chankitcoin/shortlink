/* global __ENV */
// k6 scenarios for GET /api/v1/r/:code (docs/test-plan.md §5). Run through `npm run load -- <scenario>`,
// which starts an isolated stack (in-memory Mongo + Redis) and passes the env below.
import http from 'k6/http';
import exec from 'k6/execution';
import { check } from 'k6';
import { Counter, Rate } from 'k6/metrics';

const SCENARIO = __ENV.SCENARIO || 'smoke';
const BASE = __ENV.BASE_URL || 'http://127.0.0.1:4000';
const HOT = Number(__ENV.HOT_CODES || 100);
const COLD = Number(__ENV.COLD_CODES || 10000);
const SCALE = Number(__ENV.DURATION_SCALE || 1); // 0.1 = ten times shorter, for trying scripts only
const secs = (s) => `${Math.max(1, Math.round(s * SCALE))}s`;

// Must match scripts/load/run.mjs: seeded links are c<base36, 6 digits> (hot first, then cold).
const code = (n) => `c${n.toString(36).padStart(6, '0')}`;
// A real browser UA: the API does not count bots, and L4 compares counted clicks with 302s.
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const redirects = new Counter('redirects_302');
const limited = new Counter('limited_429');
const unavailable = new Counter('unavailable_5xx');
const notFound = new Counter('notfound_404');
const unexpected = new Rate('unexpected_status');

const constant = (rate, seconds, vus) => ({
  executor: 'constant-arrival-rate',
  rate,
  timeUnit: '1s',
  duration: secs(seconds),
  preAllocatedVUs: vus,
  maxVUs: vus * 4,
});

const STEP_SECONDS = 30;
const RAMP_STEPS = 20;
const RAMP_MAX = Number(__ENV.RAMP_MAX_RPS || 500);
const rampStages = [];
for (let i = 1; i <= RAMP_STEPS; i++) {
  rampStages.push({
    target: Math.round((RAMP_MAX * i) / RAMP_STEPS),
    duration: secs(STEP_SECONDS),
  });
}

const SCENARIOS = {
  smoke: { exec: 'hot', opts: constant(20, 30, 20), expect: [302], p95: 200, p99: 1000, err: 0 },
  L1: { exec: 'hot', opts: constant(200, 300, 100), expect: [302], p95: 50, p99: 150, err: 0.001 },
  L2: {
    exec: 'cold',
    opts: constant(100, 300, 100),
    expect: [302],
    p95: 150,
    p99: 1000,
    err: 0.001,
  },
  L3: {
    exec: 'ramp',
    opts: {
      executor: 'ramping-arrival-rate',
      startRate: 1,
      timeUnit: '1s',
      stages: rampStages,
      preAllocatedVUs: 200,
      maxVUs: 2000,
    },
    expect: [302],
  },
  L5: { exec: 'single', opts: { ...constant(400, 60, 20), timeUnit: '1m' }, expect: [302, 429] },
  L6: {
    exec: 'missing',
    opts: constant(200, 120, 100),
    expect: [404],
    p95: 100,
    p99: 1000,
    err: 0.001,
  },
  L7: {
    exec: 'outage',
    opts: constant(100, 180, 100),
    expect: [302],
    p95: 300,
    p99: 1500,
    err: 0.001,
  },
};
SCENARIOS.L4 = SCENARIOS.L1; // same traffic as L1; run.mjs then compares clicks with the 302 count

const S = SCENARIOS[SCENARIO];
if (!S) throw new Error(`unknown SCENARIO ${SCENARIO}`);

const thresholds = {};
if (S.p95) thresholds['http_req_duration'] = [`p(95)<${S.p95}`, `p(99)<${S.p99}`];
if (S.err !== undefined) thresholds['unexpected_status'] = [`rate<=${S.err}`];
if (SCENARIO === 'L3') {
  // Declaring a threshold makes k6 export the per-step sub-metric; they never fail the run.
  for (let i = 0; i < RAMP_STEPS; i++) {
    thresholds[`http_req_duration{step:s${String(i).padStart(2, '0')}}`] = ['max>=0'];
  }
}
if (SCENARIO === 'L7') {
  for (const p of ['before', 'outage', 'recovering', 'after']) {
    thresholds[`http_req_duration{phase:${p}}`] = ['max>=0'];
    thresholds[`unexpected_status{phase:${p}}`] = ['rate>=0'];
  }
}

export const options = {
  scenarios: { [SCENARIO]: { ...S.opts, exec: S.exec } },
  thresholds,
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  discardResponseBodies: true,
};

function hit(c, tags) {
  const res = http.get(`${BASE}/api/v1/r/${c}`, {
    redirects: 0, // never follow: the destination is a placeholder, nothing may leave the machine
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    tags,
  });
  if (res.status === 302) redirects.add(1, tags);
  else if (res.status === 429) limited.add(1, tags);
  else if (res.status === 404) notFound.add(1, tags);
  else if (res.status >= 500 || res.status === 0) unavailable.add(1, tags);
  unexpected.add(!S.expect.includes(res.status), tags);
  check(res, { 'expected status': (r) => S.expect.includes(r.status) });
  return res;
}

export function hot() {
  hit(code(Math.floor(Math.random() * HOT)));
}
export function cold() {
  hit(code(HOT + Math.floor(Math.random() * COLD)));
}
export function single() {
  hit(code(0));
}
export function missing() {
  // Valid format, not in the database: every code is new, so every request is a cache miss.
  hit(`z${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}`);
}
export function ramp() {
  const step = Math.min(
    RAMP_STEPS - 1,
    Math.floor((Date.now() - exec.scenario.startTime) / (STEP_SECONDS * 1000 * SCALE)),
  );
  hit(code(Math.floor(Math.random() * HOT)), { step: `s${String(step).padStart(2, '0')}` });
}
export function outage() {
  // run.mjs stops Redis at OUTAGE_START and starts it again at OUTAGE_END (seconds into the run).
  const t = (Date.now() - exec.scenario.startTime) / 1000;
  const a = Number(__ENV.OUTAGE_START || 60);
  const b = Number(__ENV.OUTAGE_END || 120);
  const phase = t < a ? 'before' : t < b ? 'outage' : t < b + 15 ? 'recovering' : 'after';
  hit(code(Math.floor(Math.random() * HOT)), { phase });
}

export function handleSummary(data) {
  const out = { stdout: textSummary(data) };
  if (__ENV.SUMMARY_PATH) out[__ENV.SUMMARY_PATH] = JSON.stringify(data, null, 2);
  return out;
}

function textSummary(data) {
  const m = data.metrics;
  const d = m.http_req_duration ? m.http_req_duration.values : {};
  const c = (n) => (m[n] ? m[n].values.count : 0);
  return [
    `scenario ${SCENARIO}`,
    `requests ${c('http_reqs')}  302=${c('redirects_302')} 404=${c('notfound_404')} 429=${c('limited_429')} 5xx/fail=${c('unavailable_5xx')}`,
    `latency ms  p50=${(d.med || 0).toFixed(1)} p90=${(d['p(90)'] || 0).toFixed(1)} p95=${(d['p(95)'] || 0).toFixed(1)} p99=${(d['p(99)'] || 0).toFixed(1)} max=${(d.max || 0).toFixed(1)}`,
    `unexpected status rate ${m.unexpected_status ? (m.unexpected_status.values.rate * 100).toFixed(3) : 'n/a'}%`,
    `dropped iterations ${c('dropped_iterations')}`,
    '',
  ].join('\n');
}
