# Shortlink

A URL shortener with click statistics, QR codes and a Thai user interface in light and dark mode. Built as a portfolio project: a Next.js front end, a NestJS API and one shared TypeScript package in a single repository.

**Status:** the features are complete and tested locally and in CI. It is **not deployed yet**, so there is no live demo. The numbers below come from a development machine, not from production.

![Dashboard with 30 days of clicks](docs/screenshots/light-desktop-dashboard.png)

## What it does

- **Short links:** random 7-character codes or your own alias, with edit, disable, delete, search and sorting.
- **Statistics:** clicks per day, country, device, browser and referrer, in Asia/Bangkok time. Every chart is also available as a table.
- **QR codes:** PNG and SVG for every link.
- **Link safety:** new destinations are checked against a blocklist and Google Safe Browsing, and re-checked later. Suspicious links show a warning page, blocked links do not open.
- **Accounts:** email verification, password reset, sign-in on several tabs, and account deletion that removes the user's data.

| Links                                                      | Link detail, dark mode                                                     |
| ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| ![List of links](docs/screenshots/light-desktop-links.png) | ![Link detail with QR code](docs/screenshots/dark-desktop-link-detail.png) |

<p>
  <img src="docs/screenshots/light-mobile-dashboard.png" alt="Dashboard on a phone, light mode" width="240">
  <img src="docs/screenshots/dark-mobile-dashboard.png" alt="Dashboard on a phone, dark mode" width="240">
</p>

The data in the screenshots is sample data.

## How it works

```mermaid
flowchart LR
  B[Browser] -->|pages| W[Next.js web]
  B -->|"/code"| W
  W -->|"rewrite /api/v1 and /code"| A[NestJS API]
  A -->|cached link| R[(Redis)]
  A -->|on a cache miss| M[(MongoDB)]
  A -.->|click event| Q[BullMQ queue in Redis]
  Q -.-> K[Click worker]
  K -->|batches| M
```

A redirect never waits for statistics: the API answers from the Redis cache and puts the click in a queue, and a worker writes clicks to MongoDB in batches. If Redis is down, redirects still work from MongoDB; clicks during the outage are lost by design.

| Part              | Technology                                                         |
| ----------------- | ------------------------------------------------------------------ |
| `apps/web`        | Next.js 15, React, Tailwind CSS 4, Radix UI                        |
| `apps/api`        | NestJS, Mongoose, BullMQ, Redis                                    |
| `packages/shared` | Types, limits and validation constants used by both                |
| Tests             | Jest, Supertest, Vitest, Testing Library, Playwright, axe, k6, ZAP |

## Security choices

- Passwords use argon2id. The access token lives in memory for 15 minutes; the refresh token is an `HttpOnly` cookie that changes on every use, and reuse of an old one ends the session family.
- All queries for user data go through a repository that always adds the owner's id. A raw query without it throws.
- Redirect targets are checked for private and internal addresses (SSRF), and user input cannot become a MongoDB operator.
- Pages use a Content Security Policy with a nonce for scripts.
- Rate limits count IPv6 clients by /64 network, so rotating addresses does not help. Login locks after repeated failures.
- Confirming an email address needs the password chosen at sign-up, so a link alone cannot activate an account that someone else created. After 10 failed logins for one email within an hour, from any IP, login also needs a captcha.
- IP addresses are stored only as a keyed hash, and raw click events are deleted after 90 days.

## Test results

Measured on 2026-12-18. Details and open points: [test report](docs/TEST-REPORT.md), [load test](docs/LOAD-TEST.md).

| Check                            | Result (local machine or CI runner)                                 |
| -------------------------------- | ------------------------------------------------------------------- |
| Redirects, 200 per second, 5 min | p95 27.6 ms, 0 errors, all 60,001 clicks counted                    |
| Ramp to 500 redirects per second | 0 errors, ceiling not reached                                       |
| Redis stopped for 1 minute       | no failed redirects                                                 |
| Accessibility (axe, WCAG A/AA)   | no serious or critical findings, light and dark, desktop and mobile |
| Browsers                         | full-stack tests pass in Chromium, Firefox and WebKit               |
| ZAP baseline scan                | no High findings                                                    |

Not tested, because there is no staging environment yet: real email delivery, real Turnstile and Safe Browsing, Cloudflare in front of the app, load on the real hosting, and physical phones.

## Run it locally

You need Node 22 (`.nvmrc`). Docker is not needed.

**Only the interface**, with a mocked API in the browser:

```bash
npm ci
npm run build -w @shortlink/shared
NEXT_PUBLIC_API_MOCKING=enabled npm run dev -w @shortlink/web
```

Open http://localhost:3000 and sign in with `demo@example.com` / `demo-password-123`.

**The whole system:**

1. `npm run dev:stack` starts MongoDB and Redis in memory and prints two addresses. Leave it running; its data is lost when it stops.
2. `cp .env.example .env`, then fill in:
   - `MONGODB_URI` and `REDIS_URL`: the two printed addresses
   - `JWT_ACCESS_SECRET`, `REFRESH_TOKEN_SECRET`, `IP_HASH_SECRET`: a different `openssl rand -hex 32` for each
   - `APP_URL=http://localhost:3000` and `API_URL=http://localhost:4000`
3. Start the API and the web app, each in its own terminal. Neither reads the root `.env` by itself, so load it first:

   ```bash
   set -a; . ./.env; set +a
   npm run start:dev -w @shortlink/api   # terminal 2, prints emails to the console
   npm run dev -w @shortlink/web         # terminal 3
   ```

4. Optional sample data: load `.env` the same way, then `npm run seed -w @shortlink/api`. It prints the accounts and their password.

For databases that keep their data, `scripts/dev-services.sh start` downloads MongoDB and Redis into `.dev/` and runs them on 127.0.0.1:27018 and :6380. The scripts refuse the default ports 27017 and 6379 so that they never touch another database on the same machine.

## Checks

```bash
npm run lint && npm run typecheck && npm test && npm run build
npm run test:e2e        # browser tests with a mocked API
npm run test:e2e:full   # browser tests with the real API, MongoDB and Redis
```

`main` accepts changes only through a pull request with green `ci` and `e2e` checks. Use Conventional Commits and a `feat/`, `fix/`, `chore/`, `docs/` or `test/` branch.

## Documentation

- [Architecture and API contract](docs/ARCHITECTURE.md) (Thai), [OpenAPI file](docs/openapi.yaml)
- [Deployment guide](docs/DEPLOY.md), [DNS records](docs/DNS.md), [pricing](docs/PRICING.md)
- [Project plan](docs/PLAN.md), [test plan](docs/test-plan.md), [design](docs/design) (Thai)
