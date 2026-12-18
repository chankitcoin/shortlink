# Load tests (k6)

**All numbers on this page are LOCAL**: k6, one API process (Node 22), an in-memory MongoDB and a Redis, all on one shared 12-core build machine. They show how the code behaves, **not** how staging or production will behave (no network, no Render Free CPU limit, no Atlas Free 100 ops/s cap). Measured 2026-12-18 on main `ae9f4e5`; L5 (rate limit 300/min/IP) was repeated on main `bb10fe4`, which includes #32 (IPv6 counted as /64): still 300 x 302 then 101 x 429 (load average 6.1 at start). The other scenarios were not repeated; re-check them if the redirect path changes.

## How to run

```bash
npm ci
npm run build --workspace @shortlink/shared --workspace @shortlink/api
npm run load:install          # official k6 v2.4.0, SHA-256 checked, into .tools/ (git-ignored)
npm run load -- smoke         # or L1 L2 L3 L5 L6 L7 (L4 = L1 plus the click check); --scale=0.1 for a short run
npm run load:search           # GET /api/v1/links?q=... with 50,000 links for one user
```

- The runner starts its own memory MongoDB and Redis on random ports and refuses a URI that mentions `openbot` or uses 27017/6379 outside CI. It never reads `MONGODB_URI` or `REDIS_URL` from your shell.
- Reports go to `load-results/*.report.json` (git-ignored). Each has the load average of the machine at start and end: a high number means the result is pessimistic. A first pass of L1 and L6 on 2026-12-18 ran at load average 40-60 and failed (L1 p95 104 ms and p99 277 ms; L6 had 421 failed requests with 3 s MongoDB timeouts); the same code passed when the machine was quiet. Always read the load average before trusting a failure.
- CI runs only the smoke (`.github/workflows/load-smoke.yml`, not a required check, never deploys).
- k6 must send a browser User-Agent: clicks from bots are not counted by design.

## Results (redirect `GET /api/v1/r/:code`, rebased code, load average 3-17)

| ID    | Load                                                          | Result                                                                                                     | Criterion                                             |             |
| ----- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------- |
| smoke | 20 RPS, 30 s                                                  | 600 x 302, p95 8 ms, 0 errors                                                                              | error 0, p95 < 200 ms                                 | pass        |
| L1    | 200 RPS, 5 min, 100 hot codes                                 | 60,001 x 302, p50 2.3 / p95 27.6 / p99 70.0 ms, 0 errors                                                   | p95 < 50, p99 < 150, error < 0.1%                     | pass        |
| L2    | 100 RPS, 5 min, 10,000 random codes, Redis keys cleared first | 30,000 x 302, p50 2.4 / p95 7.6 / p99 16.1 ms                                                              | p95 < 150 ms                                          | pass        |
| L3    | ramp 0 to 500 RPS in 10 min                                   | 150,012 x 302, p95 7.2 ms overall, worst 30 s step p95 21 ms, 0 errors. **No ceiling found up to 500 RPS** | record the ceiling                                    | not reached |
| L4    | after L1                                                      | 60,001 counted 302 = 60,001 `clicks` docs = sum of `clickCount` 60,001, queue backlog 0 after the run      | equal within 2 min                                    | pass        |
| L5    | 1 IP, 400 req/min                                             | 300 x 302 then 101 x 429                                                                                   | first 300 pass, rest 429                              | pass        |
| L6    | 200 RPS of codes that do not exist                            | 24,001 x 404, p50 3.7 / p95 21.8 / p99 254 ms                                                              | p95 < 100 ms                                          | pass        |
| L7    | 100 RPS, Redis stopped from 60 s to 120 s                     | 18,000 x 302, 0 errors; p95 4.3 ms before, 4.5 ms during the outage, 3.8 ms recovering, 2.4 ms after       | 302 stays (fail-open), p95 < 300 ms, recovery < 1 min | pass        |

Notes and findings:

- **L3**: on a very busy host (load 21-28) the same ramp showed p95 above 200 ms from about 450 RPS. On a quiet host nothing breaks up to 500 RPS, so the real ceiling is higher than the test and is limited by CPU, not by the code path. A higher ramp (`RAMP_MAX_RPS`) is needed to find it, and only staging numbers matter.
- **L6**: each request for a different non-existent code costs **exactly one MongoDB query** (measured 1.00 per request). A negative cache (60 s) cannot help when every code is new. At 200 RPS this is fine on a local Mongo, but on Atlas Free (100 ops/s) a flood of random codes will hit the cap long before the API is busy. The per-IP limit (300/min) is the only brake, and it does not stop a distributed flood. Option if it matters: a Bloom filter or a short-code prefix check in front of Mongo (not built; not needed for launch).
- **L7**: during the outage clicks are **dropped** by design (6,004 in that run; the log says "click dropped (redis reconnecting)"). After Redis returns, BullMQ logs `Missing key for job ... moveToFinished` once: harmless, jobs that were in Redis are gone. Redirects never failed.
- **L1/L4**: the readiness probe of the runner uses a bot User-Agent so it is not counted as a click.

## Links search with 50,000 links for one user (`npm run load:search`)

`GET /api/v1/links?limit=20&q=...` (the parameter is `q`, not `search`). One user, 50,000 links, 5 RPS per query for 30 s, then 20 RPS mixed for 60 s. Local, load average 8-19. 2,407 requests, 0 errors.

| Query                            | Matches | p50 ms | p95 ms |
| -------------------------------- | ------- | ------ | ------ |
| (no search, baseline)            | 50,000  | 120    | 282    |
| `promo` (common word)            | 500     | 167    | 360    |
| `zebra` (rare word)              | 5       | 130    | 337    |
| `qwertyuiop` (no match)          | 0       | 132    | 300    |
| `launch` (inside one alias)      | 1       | 130    | 329    |
| `โปรโมชั่น` (Thai)                 | 500     | 175    | 325    |
| `ไม่มีคำนี้` (Thai, no match)        | 0       | 168    | 338    |
| `promo summer` (two words)       | 500     | 153    | 306    |
| all of the above mixed at 20 RPS |         | 172    | 405    |

**Should it be fixed? Yes, one small change, and not because of the regex.** Even the list without a search takes 120 ms at 50,000 links. A direct MongoDB test of the same queries (same data, 15 runs each) shows why: the sort `{createdAt:-1,_id:-1}` is not covered by the index `{userId, deletedAt, createdAt}`, so Mongo sorts the user's whole list in memory for every page.

| Query on 50,000 links         | now (p50) | with index `{userId:1, deletedAt:1, createdAt:-1, _id:-1}`     |
| ----------------------------- | --------- | -------------------------------------------------------------- |
| page 1, no search             | 73 ms     | **2 ms**                                                       |
| page 1, search `promo`        | 97 ms     | **5 ms**                                                       |
| page 1, search with no match  | 104 ms    | 97 ms (must read every link; unavoidable without a text index) |
| `count`, no search            | 10 ms     | 11 ms                                                          |
| `count`, search with no match | 89 ms     | 82 ms                                                          |

So: add that index (code change in the links schema, belongs to the API owner, needs a test; this PR does not touch it). A search that matches nothing still reads all 50,000 links (about 100 ms) and the page count costs about as much again; that is acceptable for one heavy user. Users with a few hundred links are not affected. Not measured: sorts other than `-createdAt`, many heavy users at once, Atlas.
