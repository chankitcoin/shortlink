# E2E (Playwright) in CI

The `e2e` job in `.github/workflows/ci.yml` is skipped until `apps/web/playwright.config.ts` exists.

For the frontend (mind):

1. `npm i -D -w @shortlink/web @playwright/test` and add to `apps/web/package.json`: `"test:e2e": "playwright test"`.
2. Create `apps/web/playwright.config.ts`. Use `webServer` to start the built app (and the API) so CI needs nothing else. Set `reporter: [['html', { open: 'never' }], ['list']]`, `use.baseURL`, `retries: process.env.CI ? 1 : 0`, project `chromium` only.
3. CI gives you real Mongo (`27017`) and Redis (`6379`) services via `MONGODB_URI` / `REDIS_URL`. Locally use `npm run dev:stack` and never the host ports.
4. CI caches `~/.cache/ms-playwright` (key: lockfile hash) and `apps/web/.next/cache`. The HTML report and traces are uploaded as the `playwright-report` artifact on every run.
5. Locally: `npx playwright install chromium` once, then `npm run test:e2e`.

## ZAP baseline

`.github/workflows/zap.yml` starts the same stack in the runner and scans `http://127.0.0.1:3101` with the OWASP ZAP baseline (spider and passive rules, no attacks). It runs weekly, by hand, and on PRs that change the security headers. It is not a required check. Rules marked `FAIL` in `.zap/baseline.conf` fail the run, the rest only show in the `zap-report` artifact. Never point it at staging or production without approval.

## Full-stack E2E (real API)

`npm run test:e2e:full` runs `apps/web/playwright.fullstack.config.ts` (specs in `apps/web/e2e-full/`). Unlike `test:e2e` it does not use MSW:

- **API:** `apps/api/test/e2e-server/server.ts` starts the real NestJS app on `127.0.0.1:4100`.
  - It uses a private mongodb-memory-server and redis-memory-server (in CI, the workflow's Redis). It never uses `MONGODB_URI`.
  - Captcha, DNS, Safe Browsing and mail are fakes. Mail goes to an in-memory mailbox on `127.0.0.1:4101`.
- **Web:** a production build in `.next-e2e-full` on `127.0.0.1:3101`, which proxies `/api/v1/*` to the API.
- **Link destinations:** `http://dest.e2e.test/...` is mapped by Chromium to a local page, so no test reaches the internet.
- **Client IP:** auth endpoints allow 10 requests/min per IP, so each test sends its own `X-Forwarded-For` (198.18.0.0/15); the E2E server trusts loopback as a proxy.
- **Safe Browsing:** the mailbox port also has test-only switches: `POST /safe-browsing?state=up|down|unsafe` (answer for `dest.e2e.test`) and `POST /safety-recheck` (runs the real re-check job once). They exist only in the E2E server, never in the app.
- **Accessibility:** `a11y.spec.ts` runs axe (WCAG A/AA) on every page, dialog and redirect page in Light/Dark x desktop/mobile. Serious and critical violations fail the test; lesser ones are attached to the report. New page: add it there.
- **Other browsers:** `E2E_BROWSERS=firefox,webkit` adds them (in `apps/web`: `npx playwright test -c playwright.fullstack.config.ts --project=firefox`). `E2E_HTTPS=1` puts a local HTTPS proxy in front (`E2E_TLS_PORT`, default 3102; needs `openssl`), which WebKit needs for the Secure cookie. `.github/workflows/browsers.yml` runs both every night and on PRs that change these specs; it is not a required check.
- **Theme and size:** `flow`, `account` and `links` run in every pair. Light desktop is the default project (`fullstack`, all specs); `dark-desktop`, `light-mobile` and `dark-mobile` (Pixel 7) repeat the three main specs in the required `e2e` job. With `E2E_BROWSERS` the same pairs exist as `firefox-*` and `webkit-*`, for `browsers.yml` only. Firefox has no mobile emulation, so there "mobile" is a phone-sized touch screen. In specs, use `visibleLinks` and `linkAction` from `helpers.ts`: a phone shows cards with a menu, not the table. One pair only: `--project=dark-mobile`.
- **Specs:** `flow` (E2E-FLOW-01 = E2E-01 + E2E-05), `a11y`, `account` (E2E-02, 03, 07, 08, 09, SEC-BF-05), `links` (E2E-04, 04b, 06), `session-tabs` (E2E-11, 11b), `content` (XSS, dashboard numbers, headers, 375 px, QR), `no-js` (SEC-FORM-01).
