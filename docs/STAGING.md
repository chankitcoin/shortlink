# Staging and production plan (phase 5) — DRAFT, nothing is deployed

**Chosen plan (owner decision): self-host on this machine behind a Cloudflare Tunnel, see [`docs/SELF-HOST.md`](SELF-HOST.md).** The text below is the alternative plan (Render, Atlas, Upstash, Vercel) and is not used now.

Author: เจ็ท (DevOps). Status: proposal only. **No deploy, no DNS change, no sign-up has been done.** Every step marked 🔒 needs the user's approval (ask via มะลิ).

## 1) What has to run

| Part             | Needs                                               | Notes (from ARCHITECTURE §11 and code)                                                                                           |
| ---------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Web (Next.js 15) | Node 22, `npm run build`, `next start -p 3000`      | Rewrites `/api/v1/*` to `API_URL` when it is set                                                                                 |
| API (NestJS)     | Node 22, `node dist/main.js`, `PORT` (default 4000) | Also runs worker (click queue) and re-check jobs. `WORKER` env decides if the worker runs in-process                             |
| MongoDB          | Atlas M0 (512 MB, free)                             | Clicks use time series + 90 day TTL. Set an alert near 400 MB                                                                    |
| Redis            | Upstash (free tier)                                 | BullMQ needs a non-eviction Redis with TCP (`rediss://`). Check the free tier command limit against click volume before choosing |
| Mail             | `SMTP_*` of any provider (none approved yet)        | Production needs `MAIL_PROVIDER=smtp` and all `SMTP_*`. `console` logs the links: staging only, without real users               |
| Turnstile        | Cloudflare Turnstile keys                           | Staging uses the public test keys                                                                                                |

## 2) Hosting options (pick one, 🔒 sign-ups need approval)

| Option              | Web                                       | API                             | Cost                               | Pros                                                             | Cons                                                                                                                                                                               |
| ------------------- | ----------------------------------------- | ------------------------------- | ---------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A (recommended)** | Vercel Hobby                              | Render free web service         | 0                                  | Matches PLAN, no server to patch, HTTPS built in, preview per PR | Render free sleeps after 15 min idle (cold start 30–60 s, bad for redirects); Vercel Hobby is non-commercial                                                                       |
| B                   | Vercel Hobby                              | Fly.io (smallest VM, always on) | about 2–5 USD/month, card required | No cold start, region near users                                 | Costs money, needs card                                                                                                                                                            |
| C                   | This machine + existing Cloudflare Tunnel | same host                       | 0                                  | Fast to try                                                      | Shares the host with OpenBot, no Docker, one machine is a single point of failure, and the tunnel belongs to the existing system. **Do not use unless the user explicitly agrees** |

Recommendation: A for staging (cold start is acceptable there). For production redirects, move the API to an always-on plan (B) or keep A and accept the wake-up delay. Decide with the user before phase 5.

## 3) Domain and DNS plan (🔒 no DNS change until approved)

Facts (read-only, from มะลิ): zone `macdev.online` exists in Cloudflare, has no `short` record, and already has proxied CNAMEs to a Cloudflare Tunnel. **Existing records are never edited or deleted.**

- Use **one-level** names so the free Cloudflare Universal certificate covers them: `short-staging.macdev.online` (staging) and `short.macdev.online` (production). Names like `staging.short.macdev.online` are not covered by the free cert.
- Records to add (nothing else):
  - `short-staging` CNAME → Vercel target for the staging project (DNS only at first, so Vercel can issue its certificate; then decide on proxy).
  - `short` CNAME → same pattern, created only at production go-live.
- Redirect path: ARCHITECTURE §11.7 says redirect must not go through Next middleware. Two ways, decide at deploy:
  1. **Cloudflare Worker route** on `short.macdev.online/api/v1/r/*` that forwards straight to the API origin; everything else goes to Vercel. Fastest, free tier is enough, but needs the zone to be proxied for that name.
  2. **Next rewrite** `/api/v1/*` → API (already supported by `API_URL`). Simpler, one extra hop.
- Rollback: delete only the new `short*` record(s). Takes effect within the TTL (set 300 s).

## 4) Environment and secrets

- All names are in `.env.example`. Values live only in each platform's secret store (Vercel env, Render env, Atlas, Upstash). Never in git, chat or CI logs.
- Staging and production use **different** secrets: `JWT_ACCESS_SECRET`, `REFRESH_TOKEN_SECRET`, `IP_HASH_SECRET` (random, at least 32 bytes each, generated by the user or by me on the platform, not pasted in chat). Rotating `IP_HASH_SECRET` breaks unique-visitor continuity, so note it in the runbook.
- `TRUST_PROXY=1` behind one proxy (Vercel or Render); verify the real client IP is used by the rate limiter before opening to the public. Production refuses to start with `TRUST_PROXY=true`, because then any client could write its own IP.
- Production also refuses to start when `APP_URL` is not https, when two of the three secrets above are equal, or when a numeric setting (`PORT`, `REDIRECT_RATE_LIMIT`, `CLICK_BATCH_SIZE`, ...) is not a number in its allowed range. Empty means the default.
- While short links go through the Next rewrite (`/:code` → API `/api/v1/r/:code`, temporary until the Cloudflare Worker decision), the API sits one hop further back: set `TRUST_PROXY` to the real number of hops (e.g. platform proxy + Next = `2`) and check that Next really forwards `X-Forwarded-For`. Otherwise every redirect looks like it comes from the Next server's IP, so the redirect rate limit and unique-visitor hashing break.
- **`TRUST_PROXY=2` is only safe if every request really passes 2 proxies.** If the API host is also reachable directly (one hop, e.g. its public `onrender.com` URL), a client can write its own `X-Forwarded-For` entry there and get a new rate-limit identity per request: login lock, auth, redirect limits and unique visitors are all bypassed. Before going live, either block direct access to the API (private network or firewall) or keep `TRUST_PROXY` at the hop count of the shortest path.
- `NEXT_PUBLIC_*` values are public by design (only the Turnstile site key).
- Safety check: staging `MONGODB_URI` must be an Atlas URI. The guard `scripts/assert-safe-uri.mjs` already blocks the host system's default ports.

## 5) CI/CD flow

```
PR -> CI (lint, typecheck, test, build, e2e) -> review -> merge to main
main -> (manual, owner-approved) deploy to STAGING (see docs/DEPLOY.md; auto deploy is OFF)
tag vX.Y.Z (or manual approval) -> 🔒 PRODUCTION
```

- Deploys are **manual**: `render.yaml` sets `autoDeployTrigger: off` and `apps/web/vercel.json` disables git deployments. Nothing deploys on merge. Each deploy needs the owner's approval (docs/DEPLOY.md).
- Production is a separate Vercel project/Render service, deployed only by a manual action the user approved.
- GitHub environments `staging` / `production` with required reviewer on production (needs the repo admin permission that the GitHub App now has; 🔒 do not enable until approved). `main` is protected by a ruleset the user set on 2026-12-18: PR required, `ci` + `e2e` required, no force push, no deletion, no bypass.
- Database changes: the app builds every collection and index at boot, in production too, and refuses to start if one cannot be built, so a failed boot in the Render log is the signal to look at; any destructive migration needs a written plan and approval first.

## 6) Monitoring and logging

| Need   | Proposal                                                                                                              | Cost |
| ------ | --------------------------------------------------------------------------------------------------------------------- | ---- |
| Uptime | UptimeRobot or Better Stack free monitor on `/api/v1/health` (200 degraded means Redis is down but the service works) | 0    |
| Errors | Sentry free (web + api), source maps uploaded in CI                                                                   | 0    |
| Logs   | Platform logs (Vercel, Render). Keep JSON logs, no IPs, emails or tokens                                              | 0    |
| Alerts | Atlas storage over 400 MB, Upstash daily command usage over 80 percent, health down 2 checks in a row                 | 0    |

## 7) Backup and recovery

- Atlas M0 has **no automatic backup**. Weekly `mongodump` of `users`, `links`, `linkDailyStats`, `blockedDomains` (skip `clicks`, it is rebuildable and capped) with `scripts/ops/backup.sh`, run by hand (no scheduled job exists), encrypted, stored in private storage the user approves (🔒). A scheduled job needs the owner's approval and a secret store first. Restore drill once before launch.
- Redis holds only cache and queue, so no backup. Losing it loses at most the pending click batch.
- RPO about 7 days, RTO about 1 hour for staging. Tighten for production if the user wants.

## 8) Security checklist before going public

- [ ] If Sentry is switched on: the browser connects to Sentry directly, so Sentry sees the visitor's IP on the connection. The SDK asks it not to store it; also turn on "Prevent Storing of IP Addresses" in the Sentry project, and name Sentry in the privacy page
- [ ] HTTPS only, HSTS, CSP from Helmet verified on the real domain
- [ ] Rate limits verified behind the proxy (real IP, not the proxy IP)
- [ ] Short-link redirects via the Next rewrite: `TRUST_PROXY` matches the hop count and the API logs the client IP from `X-Forwarded-For` (not the Next server IP)
- [ ] Turnstile widget allows exactly the host of `APP_URL`: the API refuses tokens solved on any other host
- [ ] Web and API released together: an old web build sends no Turnstile `action` and no password on verify-email
- [ ] Turnstile real keys, mail provider approved, SPF/DKIM/DMARC records for the sender domain (🔒 DNS)
- [ ] Atlas network access limited (M0 allows only IP allow-list; Render free has no fixed IP, so allow 0.0.0.0/0 with strong user and password, or use a paid fixed-IP tier) — **trade-off to decide**
- [ ] GitHub secret scanning and Dependabot on; `npm audit` clean for high issues
- [ ] No secrets in logs; error pages do not leak stack traces

## 9) Order of work and what needs approval

1. 🔒 Choose hosting option (A/B) and monthly cost ceiling.
2. 🔒 Create accounts: Atlas, Upstash, Vercel, Render (user signs up, then gives access via the platforms' own sharing or the OpenBot Vault, not chat).
3. Staging deploy from `main`; smoke test: register, verify (console mail is not viable, so use a real provider or a test inbox), create link, redirect, stats.
4. 🔒 DNS: add `short-staging` CNAME only.
5. Run the k6 load test on staging (phase 4 plan), fix findings.
6. 🔒 Production go-live: `short` CNAME, Worker route if chosen, real mail provider, backups running, monitors on.

## 10) Open questions for the user

1. Is the Render cold start acceptable for production redirects, or should the API run always-on (small monthly cost)?
2. Which mail provider (or accept the signup-without-email limitation on staging)?
3. OK to allow Atlas from 0.0.0.0/0 with a strong password, or pay for a fixed IP option?
4. Redirect proxy: Cloudflare Worker route or plain Next rewrite?
