# E2E (Playwright) in CI

The `e2e` job in `.github/workflows/ci.yml` is skipped until `apps/web/playwright.config.ts` exists.

For the frontend (mind):

1. `npm i -D -w @shortlink/web @playwright/test` and add to `apps/web/package.json`: `"test:e2e": "playwright test"`.
2. Create `apps/web/playwright.config.ts`. Use `webServer` to start the built app (and the API) so CI needs nothing else. Set `reporter: [['html', { open: 'never' }], ['list']]`, `use.baseURL`, `retries: process.env.CI ? 1 : 0`, project `chromium` only.
3. CI gives you real Mongo (`27017`) and Redis (`6379`) services via `MONGODB_URI` / `REDIS_URL`. Locally use `npm run dev:stack` and never the host ports.
4. CI caches `~/.cache/ms-playwright` (key: lockfile hash) and `apps/web/.next/cache`. The HTML report and traces are uploaded as the `playwright-report` artifact on every run.
5. Locally: `npx playwright install chromium` once, then `npm run test:e2e`.
