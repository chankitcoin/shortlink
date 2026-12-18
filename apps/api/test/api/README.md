# API tests (phase 2)

Supertest tests for auth, links, redirect and security cases. Test IDs map to `docs/test-plan.md`.

The suites were written against the contract (ARCHITECTURE, openapi.yaml) and now run against the real app.
Endpoints that are not built yet are skipped: redirect (`@Controller('r')`) and health (`@Controller('health')`)
are detected in `src/`. Set `API_TEST_FEATURES=all` to run them anyway.

## What the app provides (seams the tests use)

| Item                 | Where / contract                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| `AppModule.forRoot`  | `src/app.module.ts`; config from `loadConfig(env)` (`src/config/app-config.ts`)                    |
| `configureApp`       | `src/app.setup.ts`: prefix `api/v1`, helmet, CORS, cookies, pipes, filter (shared with `main.ts`)  |
| `MailService`        | `src/mail/mail.service.ts`, `send({to, subject, text, kind})`; mails contain a link with `?token=` |
| `CaptchaVerifier`    | `src/captcha/captcha.ts`, `verify(token, ip, action): Promise<boolean>`                            |
| `SafeBrowsingClient` | `src/links/url-safety/safe-browsing.ts`, `check(url)` → `'safe' \| 'unsafe' \| 'unavailable'`      |
| `DnsResolver`        | `src/links/url-safety/dns-resolver.ts`, `resolve(host): Promise<string[]>`                         |
| `URL_BLOCKLIST`      | env of the app; tests set `bad.test`, `xn--bcher-kva.test` (`BLOCKLIST` in `harness.ts`)           |
| Click worker         | must run in the same process in tests (redirect suite, later)                                      |

If a name changes, change `SEAMS` in `harness.ts` only.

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
