# API tests (phase 2)

Supertest tests for auth, links, redirect and security cases. Test IDs map to `docs/test-plan.md`.

The suites are written against the contract (ARCHITECTURE, openapi.yaml) before the code exists.
They **skip on their own** until `src/app.module.ts` and `src/app.setup.ts` exist.

## What the app must provide

| Item                  | Contract                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `src/app.module.ts`   | `export class AppModule`; reads `MONGODB_URI`, `REDIS_URL` and secrets from `process.env` at module init            |
| `src/app.setup.ts`    | `export function setupApp(app)`: global prefix, pipes, filters, cookie parser, `trust proxy`. `main.ts` uses it too |
| `MailService`         | `src/mail/mail.service.ts`, method `send({to, subject, text, html?})`; mails contain a link with `?token=`          |
| `CaptchaService`      | `src/auth/captcha.service.ts`, method `verify(token): Promise<boolean>`                                             |
| `SafeBrowsingService` | `src/links/safe-browsing.service.ts`, method `check(url): Promise<'safe' \| 'unsafe'>`, throws when down            |
| `DnsResolver`         | `src/links/dns-resolver.service.ts`, method `resolve(hostname): Promise<string[]>` (A + AAAA)                       |
| Click worker          | Runs in the same process in tests (no separate worker needed for clicks to reach Mongo)                             |

If a name differs, change `SEAMS` in `harness.ts` only.

## Safety

- `infra.ts` refuses any Mongo URI that is not local, uses port 27017 outside CI, contains `openbot` or whose DB name does not start with `shortlink_test`.
- Redis must be local; port 6379 only in CI. Tests never shut down the shared CI Redis (`redis-down` starts its own).
- All secrets in tests are fake values. No real mail, captcha, Safe Browsing or DNS is used.

## Run

```bash
npm test -w @shortlink/api                       # locally: mongodb-memory-server + redis-memory-server
API_TEST_PHASE=3 npm test -w @shortlink/api      # also run phase-3 cases (QR, stats)
API_TEST_REDIRECT_BASE=/r npm test -w @shortlink/api  # if redirect is mounted outside /api/v1
```

In CI the Redis service container is used via `REDIS_URL`; Mongo always runs in memory (replica set, one node).

## Files

| File                                    | Covers                                                     |
| --------------------------------------- | ---------------------------------------------------------- |
| `auth.api.test.ts`                      | API-REG, VER, LOG, REF, PW, ME; SEC refresh reuse, lockout |
| `links.api.test.ts`                     | API-LNK, LST, ID                                           |
| `redirect.api.test.ts`                  | API-R, API-H                                               |
| `security/idor.api.test.ts`             | SEC-IDOR-01..11 (route list check included)                |
| `security/nosql.api.test.ts`            | SEC-NOSQL-01..06                                           |
| `security/ssrf.api.test.ts`             | SEC-SSRF-01..08                                            |
| `security/account-deletion.api.test.ts` | API-ME-03, retiredCodes                                    |
| `security/redis-down.api.test.ts`       | API-R-09, SEC-RL-05, API-H-02                              |
