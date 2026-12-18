import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 3100);
// PW_CHANNEL=chrome uses the installed Google Chrome instead of the bundled Chromium.
const channel = process.env.PW_CHANNEL || undefined;
// Fake API for the /:code rewrite checks (e2e/redirect-rewrite.spec.ts). Browser API calls stay on MSW.
const fakeApiPort = Number(process.env.E2E_FAKE_API_PORT ?? 3199);

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
  },
  projects: [
    {
      name: 'light',
      use: { ...devices['Desktop Chrome'], channel, colorScheme: 'light' },
      grepInvert: /@mobile|@screenshots/,
    },
    {
      name: 'dark',
      use: { ...devices['Desktop Chrome'], channel, colorScheme: 'dark' },
      grepInvert: /@mobile|@screenshots/,
    },
    {
      name: 'mobile-dark',
      use: { ...devices['Pixel 7'], channel, colorScheme: 'dark' },
      grep: /@mobile/,
      grepInvert: /@screenshots/,
    },
    { name: 'shots', use: { channel }, grep: /@screenshots/ },
  ],
  webServer: [
    {
      command: 'node e2e/fake-api.mjs',
      url: `http://127.0.0.1:${fakeApiPort}/health`,
      reuseExistingServer: !process.env.CI,
      env: { FAKE_API_PORT: String(fakeApiPort) },
    },
    {
      // Production build (faster and steadier than dev), API mocked by MSW, Turnstile test key.
      // API_URL is read at build time and turns on the /api/v1 + /:code rewrites.
      command: `npx next build && npx next start -p ${port}`,
      url: `http://127.0.0.1:${port}/login`,
      timeout: 300_000,
      reuseExistingServer: !process.env.CI,
      env: {
        NEXT_PUBLIC_API_MOCKING: 'enabled',
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA', // Cloudflare's public test key
        // Points at the fake API: error reporting is on here, off in the full-stack suite.
        NEXT_PUBLIC_SENTRY_DSN: `http://publickey@127.0.0.1:${fakeApiPort}/1`,
        NEXT_DIST_DIR: '.next-e2e',
        API_URL: `http://127.0.0.1:${fakeApiPort}`,
      },
    },
  ],
});
