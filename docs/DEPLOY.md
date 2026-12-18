# Deploy runbook (staging)

**Chosen plan (owner decision): self-host on this machine behind a Cloudflare Tunnel, see [`docs/SELF-HOST.md`](SELF-HOST.md).** The text below is the alternative plan (Render, Atlas, Upstash, Vercel) and is not used now.

**Nothing here has been run.** Every step marked 🔒 needs the owner's explicit approval first (sign-ups, payment, creating services, DNS, secrets). No workflow in this repo deploys or backs up automatically.

Prices and limits: see `docs/PRICING.md`. Variables: see `.env.example` (web vs api). DNS: `docs/DNS.md`.

## The API refuses to start when (checked at boot, `apps/api/src/config/app-config.ts`)

- `TRUST_PROXY=true` (use a number of proxies), or a wrong-range number in a numeric variable (`PORT`, `REDIRECT_RATE_LIMIT`, `REDIRECT_DB_TIMEOUT_MS`, ...).
- `APP_URL` is not `https://` (loopback is the only exception), or `APP_URL` / `API_URL` / `SAFE_BROWSING_API_KEY` / `TURNSTILE_SECRET` / `MAIL_PROVIDER` is missing (the two keys may be missing only with `LOCAL_ONLY_MODE=true` or `PUBLIC_WITHOUT_KEYS=true`, see `docs/SELF-HOST.md` §4), or `MAIL_PROVIDER=smtp` without all five `SMTP_*`.
- `JWT_ACCESS_SECRET`, `REFRESH_TOKEN_SECRET` and `IP_HASH_SECRET` are not all different, or any is shorter than 32 characters.
- `TURNSTILE_SECRET` is one of Cloudflare's public test keys.
- A secret, key or URL still has the example value `CHANGE_ME`.
- `LOCAL_ONLY_MODE=true` (no CAPTCHA, no Safe Browsing) while `APP_URL`, `API_URL` or `API_HOST` is not a loopback address. See `docs/SELF-HOST.md`.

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

## Client IP and TRUST_PROXY

Per-IP limits (login lock, auth limit, redirect limit), the captcha check and the stored visitor hash all use one function, `clientIp()` in the API. The web server uses no IP itself.

**Self-hosted behind a Cloudflare Tunnel (the chosen setup).** Visitor → Cloudflare → `cloudflared` → Next on `127.0.0.1` → rewrite → API on `127.0.0.1`:

| Variable      | Process | Value                   | Why                                                                             |
| ------------- | ------- | ----------------------- | ------------------------------------------------------------------------------- |
| `TRUST_PROXY` | API     | `loopback`              | Believe `X-Forwarded-For` only from this machine, up to the first other address |
| `API_HOST`    | API     | empty (= `127.0.0.1`)   | Nobody outside this machine can call the API directly                           |
| `WEB_HOST`    | Web     | empty (= `127.0.0.1`)   | Nobody can reach Next without passing Cloudflare                                |
| `API_URL`     | Web     | `http://127.0.0.1:4000` | Read at build time; use the real API port                                       |

How it works:

- Cloudflare [appends](https://developers.cloudflare.com/fundamentals/reference/http-headers/#x-forwarded-for) the visitor's address to an `X-Forwarded-For` the visitor sent, so the **last** entry is the real one and everything before it may be invented. `cloudflared` does not touch the header (read in its source), and Next's rewrites pass it on unchanged for `/api/*` and `/:code` (measured with Next 15.5.31).
- With `loopback` the API walks the list from the right and stops at the first address that is not this machine: the entry Cloudflare added.
- A number would depend on an exact hop count. `1` gives the same answer today, but believes whoever connects, also if the API port is ever opened; `2` takes the entry the visitor wrote. `loopback` ignores the header when the connection is not from this machine.
- `CF-Connecting-IP` is not read. It holds the same address, but needs code of its own, and the Cloudflare page does not say what happens when a visitor sends it.

**Keep it true:**

- Never set `WEB_HOST` or `API_HOST` to another address here, and point the tunnel only at the web port. A visitor who reaches Next without Cloudflare can write any IP.
- No other proxy (e.g. nginx) on this machine may forward outside traffic to these ports.
- In Cloudflare, leave [Pseudo IPv4](https://developers.cloudflare.com/network/pseudo-ipv4/) off "Overwrite Headers": it replaces IPv6 addresses with made-up IPv4 ones. Leave the "Remove visitor IP headers" transform off.
- If the header ever goes missing, all visitors look like `127.0.0.1` and share one limit: people get 429, but nobody gets around a limit.

Check after the tunnel is up, before real users: from two networks (one with IPv6), use up the login limit on the first (11 wrong logins in a minute → 429), also with an invented `X-Forwarded-For`; the second network must still get 401.

**Render and Vercel (`render.yaml`, not used now).** The API's public address takes 1 proxy and the Vercel path 2, so no single number is right for both. `render.yaml` keeps `1`: safe against invented addresses, but all visitors through Vercel share a few IPs. It needs another answer before real users. It also sets `API_HOST=0.0.0.0`, because Render connects from outside the container.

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
