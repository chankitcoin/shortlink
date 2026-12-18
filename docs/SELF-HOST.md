# Self-hosting on this machine (permanent plan)

**Status: plan and templates only. Nothing is installed, started, enabled or made public.** Every step marked 🔒 needs the owner's explicit approval (it uses `sudo`, changes the system, or exposes something). Everything under `deploy/selfhost/` and `scripts/selfhost/` is a template or a script that does nothing until a 🔒 step runs it.

Decisions already made by the owner: no Render, Atlas, Upstash, Vercel or Sentry; API, Redis and a project-owned MongoDB run on this machine; email in log mode (`MAIL_PROVIDER=console`); redirects through the Next rewrite; Next web runs here too; one public host, `short.macdev.online`, through a Cloudflare Tunnel.

## 1. Shape

```
Internet → Cloudflare → cloudflared (NEW tunnel) → Next 127.0.0.1:3480 → API 127.0.0.1:4480
                                                                         ├→ mongod 127.0.0.1:27480
                                                                         └→ redis  127.0.0.1:6480
```

- Only one public hostname. The API is never exposed separately; Next proxies `/api/v1/*` and `/:code` to it (rewrite, `API_URL` is read at **build** time).
- Everything listens on `127.0.0.1` only. In production the API (`API_HOST` unset) and web (`next start -H 127.0.0.1`) listen on 127.0.0.1 by themselves; never set `API_HOST`/`WEB_HOST` to another address.
- Never port 27017 (the OpenBot MongoDB) or 6379. `render-config.sh` refuses both.

| Unit                                  | What                   | Port            | Memory high / max | CPU quota |
| ------------------------------------- | ---------------------- | --------------- | ----------------- | --------- |
| `shortlink-mongod`                    | MongoDB 7.0.50         | 27480           | 1.5G / 2G         | 200%      |
| `shortlink-redis`                     | Redis 7.2.17           | 6480            | 350M / 450M       | 100%      |
| `shortlink-api`                       | NestJS (Node 22)       | 4480            | 768M / 1G         | 200%      |
| `shortlink-web`                       | Next 15 (Node 22)      | 3480            | 768M / 1G         | 200%      |
| `shortlink-tunnel` (separate, see §8) | cloudflared            | 20251 (metrics) | 200M / 300M       | 100%      |
| `shortlink-backup.timer` + `.service` | daily encrypted backup | —               | —                 | —         |
| `shortlink.target`                    | groups the four above  | —               | —                 | —         |

Total ceiling about 4.5 GB RAM of the ~23 GB free. Ports were free when checked (`ss -ltn`); re-check at install time.

## 2. Does not disturb OpenBot

- Dedicated user `shortlink` (not `openbot`), no shell, no login, home `/var/lib/shortlink`.
- Memory is capped per unit (`MemoryHigh` slows, `MemoryMax` kills only that unit). `OOMScoreAdjust=500` makes these processes the first the kernel kills, never OpenBot.
- `CPUWeight=50`, `Nice=5` and `CPUQuota` keep them behind OpenBot under contention.
- Own journal namespace `shortlink` with a size limit (`deploy/selfhost/journald/journald@shortlink.conf`, 300M max); read it with `journalctl --namespace shortlink -u shortlink-api`.
- mongod, redis, web and backup have `IPAddressDeny=any` + `IPAddressAllow=localhost`. The API may reach the internet (Turnstile, Safe Browsing) but **not** this machine's other networks: `IPAddressDeny=10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10 fc00::/7 fe80::/10` (Docker bridges on this machine are 172.17 to 172.30). `localhost` stays allowed, and DNS works because `/etc/resolv.conf` points to the local stub `127.0.0.53` (checked; if it ever points to a private-range server, add that address to `IPAddressAllow`).
- **Every unit runs as the same user `shortlink`, so each unit is given its own view of the disk:** api and web cannot see `/etc/shortlink` or `/var/lib/shortlink` at all (systemd reads their `EnvironmentFile` as root before that); mongod, redis, backup and tunnel get an empty `/etc/shortlink` and `/var/lib/shortlink` with only their own files bound in (`TemporaryFileSystem` + `BindPaths`). Secrets are root-only (600) unless a unit needs them: Mongo admin/app/backup passwords, `api.env`, `backup.env` are root-only; `backup.pass` is readable by `shortlink` but only the backup unit can see it. A broken-into API therefore cannot read the Mongo admin password, backups or data files.
- The web unit can write only `/opt/shortlink/current/apps/web/.next/cache`; the release code is read-only for it.
- Hardening on every unit: `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `PrivateDevices`, kernel/cgroup protections, `RestrictNamespaces`, `RestrictSUIDSGID`, empty capability set, `UMask=0077`. Writable paths are listed per unit.
- Auto-restart: `Restart=always` (5 s). Start order: mongod + redis, then api (`Wants`+`After`, so a DB restart does not take the API down), then web.

## 3. Files and where secrets live

| Path                                                                                   | Content                                                    | Mode / owner       |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------ |
| `/opt/shortlink/vendor`, `bin`                                                         | pinned MongoDB, Redis, Database Tools (checksum verified)  | shortlink          |
| `/opt/shortlink/releases/<id>`                                                         | one built release per folder; `current`, `previous` links  | shortlink          |
| `/opt/shortlink/src`                                                                   | read-only https clone of the public repo (no node_modules) | shortlink          |
| `/etc/shortlink/api.env`, `backup.env`                                                 | environment with generated secrets and DB URIs             | 600 root:root      |
| `/etc/shortlink/mongo-admin.pass`, `mongo-app.pass`, `mongo-backup.pass`, `redis.pass` | passwords, only needed by root at setup/bootstrap          | 600 root:root      |
| `/etc/shortlink/web.env`, `redis-auth.conf`, `mongod.conf`, `redis.conf`               | no secrets except the Redis password in `redis-auth.conf`  | 640 root:shortlink |
| `/etc/shortlink/backup.pass`                                                           | backup encryption passphrase (`backup.sh` insists on 600)  | 600 shortlink      |
| `/var/lib/shortlink/{mongo,redis,backups}`                                             | data                                                       | 700 shortlink      |

No secret is in the repo, in chat, or in command lines. **Copy `backup.pass` somewhere off this machine (password manager); without it backups cannot be decrypted.**

Pinned versions and SHA256 are in `scripts/selfhost/install-binaries.sh`: MongoDB 7.0.50 (`ubuntu2204` build, runs on 24.04; checksum equals MongoDB's own `.tgz.sha256` and `current.json`), Redis 7.2.17 (26 Oct 2026, compiled from the official tarball; checksum equals `redis/redis-hashes`), MongoDB Database Tools 100.20.1 (the current release). Node is the system `/usr/bin/node` (22.x). MongoDB runs standalone with auth on: the API code uses no transactions, so no replica set is needed. Redis uses `maxmemory-policy noeviction` (BullMQ requirement) and AOF.

**Support dates (checked 2026-12-18 at the official sources):** MongoDB 7.0 is supported until **31 Aug 2027** ([lifecycle page](https://www.mongodb.com/legal/support-policy/lifecycles)); MongoDB 8.0 until 31 Oct 2029. Redis 7.2 gets security fixes "extended till 7.4 end of support" ([SECURITY.md](https://github.com/redis/redis/blob/unstable/SECURITY.md)), no date published. Both lines are therefore fine today, but **plan the move to MongoDB 8.0 before mid 2027**: it must pass `npm test` and this rehearsal on 8.0 first (not tested here).

### Patching (do this when a new patch release of the same line appears)

1. Read the release notes (MongoDB: `https://downloads.mongodb.org/current.json`; Redis: `00-RELEASENOTES` of the 7.2 branch; both announce security fixes).
2. Change `*_VERSION` and `*_SHA256` in `scripts/selfhost/install-binaries.sh` to the new official values (take the checksum from the vendor's own file, never from the download itself), PR, CI, rehearsal (`bash scripts/selfhost/rehearse.sh`).
3. 🔒 After merge, as the owner: `sudo -u shortlink /opt/shortlink/src/scripts/selfhost/install-binaries.sh --prefix /opt/shortlink` (installs next to the old one, switches `bin`), take a backup first (`sudo systemctl start shortlink-backup.service`), then `sudo systemctl restart shortlink-redis shortlink-mongod`. Rollback: point `bin` links back to the old version folder in `/opt/shortlink/vendor` and restart. A MongoDB patch of the same major line needs no data migration.

## 4. Ordered steps (🔒 = needs the owner's approval)

Run every command with full paths as written; the scripts also move to `/` first, because user `shortlink` cannot read a current folder under `/var/lib/openbot`. The repo checkout you run `setup-system.sh` from can be anywhere (it is only read by root).

| #   | Command                                                                                                                                                                                                                                                           | Impact                                                                                                                                                                                                                                                                                                                                                                        | Rollback                                                                          |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 0   | `sudo <checkout>/scripts/selfhost/setup-system.sh` (no `--apply`)                                                                                                                                                                                                 | prints the plan, changes nothing                                                                                                                                                                                                                                                                                                                                              | none needed                                                                       |
| 1   | 🔒 `sudo <checkout>/scripts/selfhost/setup-system.sh --apply`                                                                                                                                                                                                     | creates user `shortlink`, folders, clones the repo, downloads and compiles binaries (a few minutes of CPU), writes configs, generated secrets and unit files, `daemon-reload`. **Starts and enables nothing**                                                                                                                                                                 | **1a** or **1b** below                                                            |
| 2   | 🔒 owner puts real `TURNSTILE_SECRET`, `SAFE_BROWSING_API_KEY` (in `api.env`) and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (in `web.env`) with `sudoedit`                                                                                                                 | the API refuses to start in production without them (also with `CHANGE_ME`). No keys: local-only mode or "Public without keys" below. Never paste them in chat                                                                                                                                                                                                                | edit back                                                                         |
| 3   | 🔒 `sudo -u shortlink /opt/shortlink/src/scripts/selfhost/release.sh build`                                                                                                                                                                                       | installs deps and builds a release folder (CPU heavy, about 4 minutes: run when `uptime` is low). Needs no database. Not started yet                                                                                                                                                                                                                                          | `release.sh gc` or delete the folder                                              |
| 4   | 🔒 `sudo systemctl enable --now shortlink-mongod shortlink-redis`                                                                                                                                                                                                 | starts both databases on loopback, about 0.5 GB RAM idle                                                                                                                                                                                                                                                                                                                      | `sudo systemctl disable --now shortlink-mongod shortlink-redis`                   |
| 5   | 🔒 `sudo env MONGO_PORT=27480 ADMIN_PASS_FILE=/etc/shortlink/mongo-admin.pass APP_PASS_FILE=/etc/shortlink/mongo-app.pass BACKUP_USER_PASS_FILE=/etc/shortlink/mongo-backup.pass /usr/bin/node /opt/shortlink/releases/<id>/scripts/selfhost/bootstrap-mongo.mjs` | runs as **root** from the release built in step 3 (it needs that release's `node_modules`; the script is short, read it first). Creates the admin user, `shortlink_app` (readWrite on `shortlink_prod` only) and `shortlink_backup` (backup+restore roles, used only by the backup timer; the app user cannot read the time-series `clicks` buckets, so a dump with it fails) | drop the users, or wipe the Mongo data folder while stopped (**1b**)              |
| 6   | 🔒 `sudo -u shortlink /opt/shortlink/src/scripts/selfhost/release.sh switch <id>`, then `sudo systemctl enable --now shortlink-api shortlink-web shortlink.target`                                                                                                | site answers on 127.0.0.1 only (still private). `switch` checks health and rolls back by itself                                                                                                                                                                                                                                                                               | `release.sh rollback`; `sudo systemctl disable --now shortlink-web shortlink-api` |
| 7   | 🔒 `sudo systemctl enable --now shortlink-backup.timer`                                                                                                                                                                                                           | daily backup at 03:30 Asia/Bangkok                                                                                                                                                                                                                                                                                                                                            | `sudo systemctl disable --now shortlink-backup.timer`                             |
| 8   | 🔒 Tunnel steps T1 to T4 (§8)                                                                                                                                                                                                                                     | **this makes the site public**                                                                                                                                                                                                                                                                                                                                                | §8 rollback                                                                       |

Before step 8 the checklist in §9 must be done.

### Local-only mode (no Turnstile and Safe Browsing keys yet)

For trying the app on this machine only. **CAPTCHA and Safe Browsing are OFF**, so sign-up, login and links work without keys. Default is off (protections on).

Switch on (instead of step 2), then build and switch a release (steps 3 and 6, because the web part is read at build time):

- `api.env`: `LOCAL_ONLY_MODE=true`, `APP_URL=http://127.0.0.1:3480`, `API_URL=http://127.0.0.1:3480` (the two keys may stay `CHANGE_ME`)
- `web.env`: `NEXT_PUBLIC_LOCAL_ONLY_MODE=true`

Open exactly `http://127.0.0.1:3480` (not `localhost`: another origin, forms are refused). From another computer: `ssh -L 3480:127.0.0.1:3480 <user>@<this machine>` and then the same address there. The verification link is in the log: `sudo journalctl --namespace=shortlink -u shortlink-api | grep verify-email | tail -1`.

What keeps it from going public:

1. The API refuses to start in this mode unless `APP_URL`, `API_URL` and `API_HOST` are loopback addresses.
2. The API answers 403 to every request that carries a public host name or Cloudflare's headers, short links included.
3. `shortlink-tunnel.service` runs `scripts/selfhost/check-public.sh` first and does not start while the API or the web build is in this mode. Reason in `journalctl --namespace=shortlink -u shortlink-tunnel`.
4. Every API start logs a warning.

**Switch off (required before step 8):** put the real keys in (step 2) or choose "Public without keys" below, `LOCAL_ONLY_MODE=` and `NEXT_PUBLIC_LOCAL_ONLY_MODE=` empty, `APP_URL` and `API_URL` back to `https://short.macdev.online`, build and switch a release, then `check-public.sh` must say ok. If a value is still `CHANGE_ME`, the API does not start and names it. Links and accounts made in this mode were never checked: delete the test ones first.

### Public without keys (the owner's explicit choice)

Opens the site **without CAPTCHA and Safe Browsing**. The owner chose this and accepts the risk: bots can sign up from many addresses, and a short link can lead to a scam or malware site. It is a separate switch and cannot be on together with local-only mode.

- `api.env`: `LOCAL_ONLY_MODE=`, `PUBLIC_WITHOUT_KEYS=true`, `MAIL_PROVIDER=none` (or `smtp`), `TRUST_PROXY=loopback`, `APP_URL` and `API_URL` = `https://short.macdev.online` (the two keys may stay `CHANGE_ME`)
- `web.env`: `NEXT_PUBLIC_LOCAL_ONLY_MODE=`, `NEXT_PUBLIC_WITHOUT_KEYS=true`, `NEXT_PUBLIC_EMAIL_OFF=true` (only with `MAIL_PROVIDER=none`), and the `NEXT_PUBLIC_LEGAL_*` values in double quotes
- then build and switch a release. `check-public.sh` refuses when the API and the web build do not agree.

What protects the site instead, for all accounts behind one IP together (IPv6: one /64): 3 sign-ups per hour and 10 per day; 20 new or changed destinations per hour and 50 per day. People behind one shared address (office, mobile network) share these numbers. The normal limits, the private-network block and `URL_BLOCKLIST` stay on.

`MAIL_PROVIDER=none`: no email is sent. New accounts work without verification, and nobody can reset a forgotten password. Because addresses are not proven, somebody can register with another person's address. Once mail is turned on, those accounts must verify before they create more links, and the real owner of an address can take the account back with "forgot password".

Back to full protection: real keys in, both switches empty, build and switch.

### Undo of step 1: two different things (never mix them)

- **1a. Uninstall the programs, keep the data** (safe): stop and disable all `shortlink-*` units, then `sudo rm /etc/systemd/system/shortlink* /etc/sudoers.d/shortlink-release /etc/systemd/journald@shortlink.conf`, `sudo rm -r /opt/shortlink`, `sudo systemctl daemon-reload`. `/var/lib/shortlink` (database and backups), `/etc/shortlink` and the user stay, so the install can be redone.
- **1b. Delete the data** 🔒 (separate approval, not reversible): this destroys the database **and the backups, which live in the same place**. First copy the newest encrypted backup and `backup.pass` somewhere else and check that it restores (§6). Only then `sudo rm -r /var/lib/shortlink /etc/shortlink` and `sudo userdel shortlink`.

## 5. Releases, switch and rollback

`scripts/selfhost/release.sh` (runs as `shortlink`, refuses root):

- `build [git-ref]` builds into `/opt/shortlink/releases/<time>-<commit>` (shared package, API, web with `API_URL=http://127.0.0.1:4480`). A folder only counts as finished once a `RELEASE` file exists.
- `switch <id>` moves the `current` symlink, remembers `previous`, restarts api then web, and health-checks API, web and the rewrite (`/api/v1/health` through web). If any check fails it **switches back by itself**.
- `rollback` goes to `previous`. `list`, `gc` (keeps the newest 3, plus current and previous) are also there.
- Restart permission: only `systemctl restart shortlink-api.service` and `shortlink-web.service` for user `shortlink`, via `/etc/sudoers.d/shortlink-release` (validated with `visudo -cf`).
- The database is not migrated by releases; a release that changes data shape needs its own plan. Switching code back does not undo data changes.

## 6. Backup and restore

- Uses the existing `scripts/ops/backup.sh` and `restore.sh` (mongodump, gzip, openssl AES-256, sha256) through `scripts/selfhost/backup-run.sh`, daily by `shortlink-backup.timer` (`03:30 Asia/Bangkok`, random delay up to 5 min, `Persistent=true` so a missed run happens on next boot). It checks the checksum, proves the file decrypts, and deletes backups older than 14 days (`BACKUP_KEEP_DAYS`).
- Restore: `scripts/ops/restore.sh <file>` into a **temporary database** (`shortlink_restore_check`), compare, then decide. Never restore over `shortlink_prod` without a fresh backup first.
- ⚠️ **Backups live on the same disk as the data (`/var/lib/shortlink/backups`). They protect against mistakes and bad releases, not against disk failure, theft or the machine dying.** For real protection copy the encrypted files elsewhere (another computer with `rsync`/`scp`, or an object store such as Cloudflare R2/Backblaze). The files are already encrypted, so copying them is safe. Choosing the destination is the owner's decision (may cost money); not set up here.
- Redis holds only queues and rate-limit counters; losing it does not lose links.

## 7. Logs

Services log to the journal namespace `shortlink` (limit in `journald@shortlink.conf`: `SystemMaxUse=300M`, 30 days max, 2G of disk always kept free). Email is in log mode, so verification/reset mails appear in `journalctl --namespace shortlink -u shortlink-api`. Anyone who can read that journal can read the links, so keep the journal readable to admins only.

## 8. Cloudflare Tunnel (NEW tunnel, separate from the existing one)

This machine already runs a cloudflared connector for something else (read-only check: running as another user, 4 ready connections). **Do not edit, restart or reuse it.** The Shortlink tunnel has its own name, credentials, config, metrics port (20251) and unit.

Templates: `deploy/selfhost/cloudflared/config.yml.example`, `deploy/selfhost/systemd/shortlink-tunnel.service` (not part of `shortlink.target` on purpose: starting it is the moment the site becomes public).

Ingress: `short.macdev.online` → `http://127.0.0.1:3480`, last rule `http_status:404` (catch-all, required).

| Step  | Command / action                                                                                                                                                                                                                                               | Who and what it needs                                                                                                                                                                                          |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1 🔒 | `cloudflared tunnel login` (browser) then `cloudflared tunnel create shortlink`, move the JSON to `/etc/shortlink/tunnel-credentials.json` (640 root:shortlink)                                                                                                | Cloudflare account owner approves the login in the browser. The credentials file lets anyone run that tunnel: keep it private. The cert from `login` lives in the home of whoever ran it; delete it afterwards |
| T2 🔒 | copy `config.yml.example` to `/etc/shortlink/cloudflared.yml`, put the new tunnel UUID in                                                                                                                                                                      | no secret in this file                                                                                                                                                                                         |
| T3 🔒 | DNS: CNAME `short.macdev.online` → `<TUNNEL-UUID>.cfargotunnel.com`, **proxied** (orange cloud). Or `cloudflared tunnel route dns shortlink short.macdev.online`                                                                                               | needs Cloudflare DNS edit on the zone; no record exists today                                                                                                                                                  |
| T4 🔒 | `/opt/shortlink/current/scripts/selfhost/check-public.sh` must say ok, then `sudo systemctl enable --now shortlink-tunnel` (does not start while local-only mode is on); check `curl -s 127.0.0.1:20251/ready` and `https://short.macdev.online/api/v1/health` | the site is public from here                                                                                                                                                                                   |

Disable / rollback, fastest first:

1. `sudo systemctl disable --now shortlink-tunnel` (site goes offline within seconds; the host then shows a Cloudflare 1033 error).
2. Delete the CNAME for `short.macdev.online`.
3. `cloudflared tunnel delete shortlink` and remove `/etc/shortlink/tunnel-credentials.json` if abandoning it.

The other tunnel and the OpenBot MongoDB are never touched by any step.

## 9. Before the site goes public (owner decisions and items still needed)

- **Local-only mode is off** (§4) and `/opt/shortlink/current/scripts/selfhost/check-public.sh` says ok. The tunnel unit checks this too.
- Real `TURNSTILE_SECRET` + site key and `SAFE_BROWSING_API_KEY` (free, but need the owner's accounts), or the owner's choice to open without them (§4, "Public without keys").
- **Email is in log mode (`MAIL_PROVIDER=console`).** Nobody outside can receive the verification or password-reset mail, so a normal visitor **cannot confirm an account or reset a password on their own**. For a public site use `MAIL_PROVIDER=none` (no verification, no password reset, the pages say so) or a mail provider (`MAIL_PROVIDER=smtp`, may cost money).
- **The Privacy and Terms pages show `[ต้องเติม]` and "draft" until the owner fills the six `NEXT_PUBLIC_LEGAL_*` values in `web.env`** (name, contact, effective date, hosting provider and country, minimum age, law), then build and switch. The neutral text around them is a proposal, not legal advice.
- `TRUST_PROXY=loopback` (already in `api.env.example`; reasons in `docs/DEPLOY.md`, "Client IP and TRUST_PROXY"). Never empty, `true` or `2`. The tunnel must point only at the web port, and no nginx/caddy may forward outside traffic to the web or API ports.
- Where to keep off-machine backups (§6).
- Read `docs/STAGING.md` section 8 (security checklist).

## 10. Tested vs untested

Tested without sudo (`scripts/selfhost/rehearse.sh`: fresh temp folder, random loopback ports, nothing installed, only the processes it started are stopped):

- pinned downloads and checksums (a damaged file is refused), real Redis 7.2.17 compile through `install-binaries.sh`, MongoDB 7.0.50
- order of §4 from a fresh `git clone` with no `node_modules`, run from a folder another user cannot read; bootstrap runs from the built release
- config rendering (refuses 27017/6379), mongod with auth and redis with password on loopback only, api and web on 127.0.0.1 only
- release build, switch, health, rollback, automatic rollback of a broken release, gc
- web with the release read-only and only `.next/cache` writable (simulated with a user and mount namespace)
- backup with the dedicated backup user → encrypted → restore into a temp DB with data equal; app user cannot touch other DBs
- machine DNS still resolves through the local resolver; `systemd-analyze verify` is clean; `systemd-analyze security --offline=true` shows every unit between 2.9 and 4.0 (OK); calendar expression valid

- local-only mode: `CHANGE_ME` refused, public `APP_URL` refused, 403 for a public host name, `check-public.sh` refuses the API and the web build in this mode and allows them again afterwards
- public without keys: starts without the two keys, `check-public.sh` refuses while API and web build disagree, the 4th sign-up from one visitor IP is refused

Tested on the real install (2026-12-18, §4 steps 1 and 3 to 7, private): `setup-system.sh --apply`, real systemd start, `current` symlink with `ReadWritePaths`, hidden `/etc/shortlink` and `/var/lib/shortlink`, `IPAddressDeny` (docker network blocked, Cloudflare reachable), journal namespace, restart of all services after `kill -9`, backup through its systemd unit and restore into a check database.

**Not tested:** a reboot, the first timed backup, backup and restore with real data volumes, real Turnstile and Safe Browsing keys, cloudflared and the public path, behaviour under load on this shared machine, a move to MongoDB 8.0.
