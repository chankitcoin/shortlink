# E2E (Playwright) in CI

The `e2e` job in `.github/workflows/ci.yml` is skipped until `apps/web/playwright.config.ts` exists.

For the frontend (mind):

1. `npm i -D -w @shortlink/web @playwright/test` and add to `apps/web/package.json`: `"test:e2e": "playwright test"`.
2. Create `apps/web/playwright.config.ts`. Use `webServer` to start the built app (and the API) so CI needs nothing else. Set `reporter: [['html', { open: 'never' }], ['list']]`, `use.baseURL`, `retries: process.env.CI ? 1 : 0`, project `chromium` only.
3. CI gives you real Mongo (`27017`) and Redis (`6379`) services via `MONGODB_URI` / `REDIS_URL`. Locally use `npm run dev:stack` and never the host ports.
4. CI caches `~/.cache/ms-playwright` (key: lockfile hash) and `apps/web/.next/cache`. The HTML report and traces are uploaded as the `playwright-report` artifact on every run.
5. Locally: `npx playwright install chromium` once, then `npm run test:e2e`.

## Full-stack E2E (real API)

`npm run test:e2e:full` runs `apps/web/playwright.fullstack.config.ts` (specs in `apps/web/e2e-full/`). Unlike `test:e2e` it does not use MSW:

- **API:** `apps/api/test/e2e-server/server.ts` starts the real NestJS app on `127.0.0.1:4100`.
  - It uses a private mongodb-memory-server and redis-memory-server (in CI, the workflow's Redis). It never uses `MONGODB_URI`.
  - Captcha, DNS, Safe Browsing and mail are fakes. Mail goes to an in-memory mailbox on `127.0.0.1:4101`.
- **Web:** a production build in `.next-e2e-full` on `127.0.0.1:3101`, which proxies `/api/v1/*` to the API.
- **Link destinations:** `http://dest.e2e.test/...` is mapped by Chromium to a local page, so no test reaches the internet.
- **Unmerged features:** steps for features not merged yet run through the API or are skipped with a note. Set `E2E_FEATURES=statsApi,linksUi` (or `all`) to force them on.
