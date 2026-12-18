# @shortlink/api

NestJS + Mongoose + Redis backend. Phase 1: data layer. Phase 2: auth (this branch), links, redirect.

## Commands

| Command                                          | What it does                                                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `npm test -w @shortlink/api`                     | Jest + Supertest on in-memory mongod and redis-server (never reads `MONGODB_URI`/`REDIS_URL`)            |
| `npm run start:dev -w @shortlink/api`            | Run the API (needs the variables of `.env` in the shell, see below; `npm run dev:stack` prints the URIs) |
| `npm run seed:memory -w @shortlink/api`          | Seed a throwaway in-memory MongoDB and print a summary                                                   |
| `MONGODB_URI=... npm run seed -w @shortlink/api` | Seed the project dev DB (`npm run dev:services` gives the URI)                                           |

Run single test files with `npm test -w @shortlink/api -- <file>`, not plain `npx jest`: the MongoDB driver 7 uses
dynamic imports, so Jest needs the `--experimental-vm-modules` flag that the script sets.

`seed` refuses a URI whose database name does not start with `shortlink` and refuses `NODE_ENV=production`.
It only replaces users under `@seed.shortlink.test` and their data. Password: `SEED_PASSWORD`, or random and printed once.

Seed content: 2 verified users (alice, bob), 9 links covering active, inactive, flagged, blocked and soft-deleted,
about 3,800 clicks over the last 30 days, matching `links.clickCount` and `linkDailyStats` rows.

## Data access rules (ARCHITECTURE §6)

- User data (`links`, `clicks`, `linkDailyStats`) goes through an `OwnedRepository` subclass. Every method takes the
  `userId` from the JWT and adds it to the filter; a filter or update that tries to set the owner throws.
- The owned schemas also carry `ownerScopePlugin`: a raw `Model.find()`/`aggregate()` without the owner filter throws
  `MissingOwnerScopeError`. Cross-user code (redirect by code, click worker, nightly job, admin) must wrap the query in
  `systemScope(...)` so it stands out in review.
- `sanitizeFilter` and `strictQuery` are on globally (`src/database/mongoose.config.ts`). Operators built by our own
  code must be wrapped with `trusted(...)`, otherwise they are turned into `$eq` and fail.
- Links are soft-deleted (`deletedAt`); the unique `code` index includes deleted links so a code is never reused.

## Running locally

1. `npm run dev:stack` (in-memory MongoDB + Redis on free ports) and copy the two URIs into `.env`.
2. Fill `JWT_ACCESS_SECRET`, `REFRESH_TOKEN_SECRET`, `IP_HASH_SECRET` with 32+ random characters
   (`openssl rand -hex 32`). Leave `TURNSTILE_SECRET` empty in dev: Cloudflare's always-pass test key is used.
3. The API does not read `.env` by itself. Load it into the shell first: `set -a; . ./.env; set +a`
   (quote values that contain spaces or `<`).
4. `npm run start:dev -w @shortlink/api` → `http://localhost:4000/api/v1`. Mail is printed to the console.

## Auth (ARCHITECTURE §4, §9, §10)

- Access JWT HS256, 15 min, in the response body. Refresh token: opaque 256-bit, cookie `refresh_token`
  (`HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`, 30 days), stored as HMAC-SHA256, rotated on every use;
  reusing a rotated token revokes the whole family. `/auth/refresh` and `/auth/logout` refuse cross-site requests.
- Verify/reset tokens: 256-bit, stored as SHA-256, single use; a new mail makes the previous link invalid.
  Unknown/used → `TOKEN_INVALID`, past lifetime → `TOKEN_EXPIRED`. Resetting the password revokes every session and
  marks the email verified (the user proved the mailbox).
- `POST /auth/verify-email` needs the mailed token **and** the sign-up password, so nobody gets a verified account by
  signing up with someone else's address. Wrong password → `403 INVALID_CREDENTIALS`, the link stays valid; 5 wrong in
  15 min per account → `423`. The real owner of the mailbox uses "forgot password".
- Login lock: 5 wrong passwords per email+IP in 15 min → `423 ACCOUNT_LOCKED` (unknown emails lock the same way).
- After 10 failed logins for one email in 60 min, from all IPs together, login needs `captchaToken`
  (`403 CAPTCHA_REQUIRED`) until one login succeeds. Not a lock, so nobody can keep the owner out.
- Turnstile: the token must be solved on the host of `APP_URL` for the form's own action (`CAPTCHA_ACTIONS` in
  `packages/shared`). Cloudflare's test secrets skip this check and are refused in production.
- Rate limits in Redis: auth endpoints 10/min/IP, `/auth/refresh` and `/auth/logout` together 120/min/IP (`429` + `Retry-After`). Redis down → `503 SERVICE_UNAVAILABLE`.
- Guards for other modules: `JwtAuthGuard` (sets `req.user = { id, emailVerified }`, rejects tokens of deleted users),
  `EmailVerifiedGuard` (`403 EMAIL_NOT_VERIFIED`), `@CurrentUser()`.
- `POST /me/delete`: moves every code to `retiredCodes`, drops `link:{code}` cache keys, then deletes links, clicks,
  daily stats, tokens and the user.
- Redirect cache key `link:{code}` is owned by `LinkCacheService` (agreed with the redirect module).

## Links (ARCHITECTURE §5, §6, §9)

- Every query goes through `LinksRepository` with the id from the JWT; another user's link, a malformed id and a
  deleted link are all `404 NOT_FOUND`. `src/links` never touches a model directly (checked by a test).
- Codes: random base36 × 7 (CSPRNG, 5 tries) or an alias (lower-cased, `ALIAS_REGEX`, reserved words →
  `ALIAS_RESERVED`). A code is free only if it is in neither `links` (deleted ones included) nor `retiredCodes`.
- URL check (`UrlValidatorService`): http/https only, no user:password, no control characters; stored in WHATWG
  normal form (punycode host). Own domain → `URL_SELF_REFERENCE`; env `URL_BLOCKLIST` + the `blockedDomains`
  collection (read at most every 60 s per process; subdomains and IDN match) → `URL_UNSAFE`; IP literal or any DNS answer that is not public unicast → `URL_PRIVATE_NETWORK`; unknown domain →
  `URL_INVALID`; DNS failure → 503. The destination itself is never fetched.
- Safe Browsing (`SafeBrowsingClient`): unsafe → `URL_UNSAFE`; no answer → saved as `status=flagged` with
  `safetyCheckPending`, settled later by `LinkSafetyRecheckService.run()` (needs a scheduler). Without
  `SAFE_BROWSING_API_KEY` (dev/test only) every URL counts as safe; production refuses to boot without it.
- Limits: 30 new URLs/hour and 100/day per user, shared by create and `PATCH originalUrl` (title/isActive
  edits are free). Redis down → 503.
- Cache: create, every PATCH, DELETE, re-check verdicts and account deletion drop `link:{code}`.
- `GET /links/:id/qr?format=png|svg` (default png) encodes the short URL only.
