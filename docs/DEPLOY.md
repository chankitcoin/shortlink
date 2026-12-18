# Deploy runbook (staging)

**Nothing here has been run.** Every step marked 🔒 needs the owner's explicit approval first (sign-ups, payment, creating services, DNS, secrets). No workflow in this repo deploys or backs up automatically.

Prices and limits: see `docs/PRICING.md`. Variables: see `.env.example` (web vs api). DNS: `docs/DNS.md`.

## The API refuses to start when (checked at boot, `apps/api/src/config/app-config.ts`)

- `TRUST_PROXY=true` (use a number of proxies), or a wrong-range number in a numeric variable (`PORT`, `REDIRECT_RATE_LIMIT`, `REDIRECT_DB_TIMEOUT_MS`, ...).
- `APP_URL` is not `https://` (loopback is the only exception), or `APP_URL` / `API_URL` / `SAFE_BROWSING_API_KEY` / `TURNSTILE_SECRET` / `MAIL_PROVIDER` is missing, or `MAIL_PROVIDER=smtp` without all five `SMTP_*`.
- `JWT_ACCESS_SECRET`, `REFRESH_TOKEN_SECRET` and `IP_HASH_SECRET` are not all different, or any is shorter than 32 characters.
- `TURNSTILE_SECRET` is one of Cloudflare's public test keys.

A failed boot shows the reason in the Render log. Fix the variable and redeploy by hand.

## Before you start

- [ ] 🔒 Owner approves the provider list and costs (Render, Atlas, Upstash or another Redis, Vercel, mail provider).
- [ ] Free-tier caveats read: Render Free sleeps after 15 min idle; Upstash Free has 500K commands/month and BullMQ can use it up; Atlas Free has 100 ops/s; Vercel Hobby is non-commercial only.
- [ ] `main` is green (`ci`, `e2e`).

## Steps

1. 🔒 **MongoDB Atlas.** Create a project and a cluster, a database user with access to the one database `shortlink_staging` only, and an IP access list (Render's outbound IPs, or `0.0.0.0/0` on Free with a strong password, owner decides). The API uses Mongoose 9 with MongoDB driver 7.9: use Atlas 6.0 or newer. Copy the connection string into the Render dashboard as `MONGODB_URI` (never into chat or git).
2. 🔒 **Redis.** Create a Redis (Upstash or Render Key Value). It must speak the Redis protocol over TCP/TLS. Put the URL in Render as `REDIS_URL`. Free Render Key Value loses data on restart: acceptable only because Redis holds cache and queue.
3. **Indexes.** Nothing to do: the API creates every collection and index (unique `links.code`, TTL, time-series `clicks`) at boot and refuses to start if one fails. After the first boot, check in Atlas that the `links` collection has the unique `code` index.
4. 🔒 **Render API.** Dashboard > New > Blueprint > this repo (`render.yaml`). Fill the `sync: false` values (see `.env.example`). Auto deploy is off: deploys are manual.
5. 🔒 **Vercel web.** Import the repo, root directory `apps/web` (settings come from `apps/web/vercel.json`, git deployments are disabled). Set `API_URL` (the API's public URL), `NEXT_PUBLIC_API_BASE`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. `NEXT_PUBLIC_API_MOCKING` must be empty.
6. 🔒 **DNS.** Create the records in `docs/DNS.md`, add the domains in Vercel and Render, wait for certificates.
7. **Smoke test** (read-only):
   ```bash
   WEB_URL=https://short.macdev.online API_URL=https://api.short.macdev.online bash scripts/ops/smoke-deploy.sh
   ```
   Also check by hand: create a link, open it from two different networks, confirm per-IP rate limiting sees different IPs (this validates `TRUST_PROXY`).
8. **Backup before real data** (see below), and do a restore rehearsal.

## Backup and restore

Tools: `npm run`-less shell scripts. Install the pinned MongoDB Database Tools (checksum verified): `bash scripts/ops/install-mongo-tools.sh`.

```bash
umask 077; openssl rand -base64 32 > ~/.shortlink-backup-pass   # keep a copy in the owner's password manager, not in git
export BACKUP_PASSPHRASE_FILE=~/.shortlink-backup-pass
export MONGODB_URI='<atlas uri incl. db name>'                   # from your shell, never pasted in chat
BACKUP_EXCLUDE_COLLECTIONS=clicks bash scripts/ops/backup.sh      # clicks is rebuildable
```

Output: `backups/shortlink-<UTC>.archive.gz.enc` and `.sha256` (git-ignored). Encrypted with AES-256, the passphrase is read from a file, the URI never appears in process arguments.

Restore (always into a **new/temporary** database first):

```bash
RESTORE_MONGODB_URI='<uri of shortlink_restore_test>' SOURCE_DB=shortlink_staging \
  bash scripts/ops/restore.sh backups/shortlink-<UTC>.archive.gz.enc
```

Rehearsal without any cloud: `node scripts/ops/rehearse-restore.mjs` (temporary in-memory databases).

There is no scheduled backup. A scheduled job needs the owner's approval and a secret store first.

## Rollback

- API: Render dashboard > Deploys > roll back to the previous deploy (manual).
- Web: Vercel > Deployments > Promote the previous one.
- Data: restore from the last encrypted backup into a temporary DB, compare, then decide.
- DNS: delete the two new records.

## Client IP and TRUST_PROXY (decide before opening to the public)

The API reads the client IP from `X-Forwarded-For` using `TRUST_PROXY` = number of proxies. Render's public `onrender.com` address is reachable directly (1 hop); through Vercel's rewrite it is 2 hops. A single number cannot be right for both:

- `TRUST_PROXY=2`: via Vercel correct, but a client calling the Render URL directly can write its own `X-Forwarded-For` entry and get a new identity per request, which bypasses the login lock and the redirect rate limit.
- `TRUST_PROXY=1` (what `render.yaml` sets): safe against spoofing, but behind the Vercel rewrite every user looks like Vercel's address, so per-IP limits and unique-visitor counts collapse onto a few IPs.

Options for the owner: block direct access to the API (e.g. Render private networking, or a shared secret header from the rewrite checked by a proxy), serve short links from the API host directly, or put Cloudflare in front of the API. Until one is chosen, staging only, no real users. Verify with two different networks (step 7).

## Known gaps

- Staging numbers are not measured. Load numbers in `docs/LOAD-TEST.md` are local only.
- Mail provider is not chosen. `MAIL_PROVIDER=console` only logs emails (nobody receives them): staging without real users. Real mail = `smtp` plus the five `SMTP_*` values from a provider the owner approves (limits: `docs/PRICING.md`; the API also limits mail to 5 per hour per address).

## Build notes (checked by simulating Render and Vercel builds)

- Render builds with `NODE_ENV=production`, which makes a plain `npm ci` skip devDependencies, so `tsc` is missing
  (exit 127). `render.yaml` therefore uses `npm ci --include=dev`. Vercel's `installCommand` does the same.
- `REDISMS_DISABLE_POSTINSTALL=1` and `MONGOMS_DISABLE_POSTINSTALL=1` stop the test-only memory servers from
  compiling Redis or downloading MongoDB during install (install went from minutes to about 30 s).
- Checked in a clean `git archive` copy: install, API build, boot with production settings and `/api/v1/health`
  answers 200; the web build command from `vercel.json` also passes. Not tried on the real platforms.

## Optional error reporting (Sentry, from #34)

`SENTRY_DSN` (API, on Render) and `NEXT_PUBLIC_SENTRY_DSN` (web, on Vercel, read at build time) are optional. Empty
means off: nothing is loaded or sent. Creating a Sentry project is a sign-up, so it needs the owner's approval first.
