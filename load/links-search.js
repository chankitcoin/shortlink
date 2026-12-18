/* global __ENV */
// k6: GET /api/v1/links?q=... for one user with many links. Driven by scripts/load/search.mjs.
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://127.0.0.1:4000';
const TOKEN = __ENV.TOKEN;
const RATE = Number(__ENV.SINGLE_RPS || 5);
const SECONDS = Number(__ENV.SINGLE_SECONDS || 30);
const MIXED_RPS = Number(__ENV.MIXED_RPS || 20);
const MIXED_SECONDS = Number(__ENV.MIXED_SECONDS || 60);

// name -> q. `none` is the list without a search (the baseline).
const QUERIES = {
  none: '',
  common: 'promo', // about 2% of the links
  rare: 'zebra', // 5 links
  notfound: 'qwertyuiop', // no match: the whole list of the user is read
  alias: 'launch', // part of one alias
  thai: 'โปรโมชั่น', // about 2%
  thaiNotFound: 'ไม่มีคำนี้',
  twoWords: 'promo summer',
};
const names = Object.keys(QUERIES);
const bad = new Counter('bad_status');

const scenarios = {};
names.forEach((name, i) => {
  scenarios[`single_${name}`] = {
    executor: 'constant-arrival-rate',
    rate: RATE,
    timeUnit: '1s',
    duration: `${SECONDS}s`,
    startTime: `${i * (SECONDS + 3)}s`,
    preAllocatedVUs: 10,
    maxVUs: 100,
    exec: 'one',
    env: { NAME: name },
    tags: { query: name },
  };
});
scenarios.mixed = {
  executor: 'constant-arrival-rate',
  rate: MIXED_RPS,
  timeUnit: '1s',
  duration: `${MIXED_SECONDS}s`,
  startTime: `${names.length * (SECONDS + 3)}s`,
  preAllocatedVUs: 20,
  maxVUs: 200,
  exec: 'mixed',
};

const thresholds = {};
for (const n of names) thresholds[`http_req_duration{query:${n}}`] = ['p(95)>=0'];
thresholds['http_req_duration{scenario:mixed}'] = ['p(95)>=0'];

export const options = { scenarios, thresholds, discardResponseBodies: true };

function get(name) {
  const q = QUERIES[name];
  const url = `${BASE}/api/v1/links?limit=20${q ? `&q=${encodeURIComponent(q)}` : ''}`;
  const res = http.get(url, {
    headers: { Authorization: `Bearer ${TOKEN}` },
    tags: { query: name },
  });
  if (!check(res, { 'status 200': (r) => r.status === 200 }))
    bad.add(1, { status: String(res.status) });
}

export function one() {
  get(__ENV.NAME);
}
export function mixed() {
  get(names[Math.floor(Math.random() * names.length)]);
}

export function handleSummary(data) {
  return { [__ENV.SUMMARY_PATH]: JSON.stringify(data) };
}
