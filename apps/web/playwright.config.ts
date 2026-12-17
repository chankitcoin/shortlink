import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 3100);
// PW_CHANNEL=chrome uses the installed Google Chrome instead of the bundled Chromium.
const channel = process.env.PW_CHANNEL || undefined;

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
  webServer: {
    // Production build (faster and steadier than dev), API mocked by MSW, Turnstile test key.
    command: `npx next build && npx next start -p ${port}`,
    url: `http://127.0.0.1:${port}/login`,
    timeout: 300_000,
    reuseExistingServer: !process.env.CI,
    env: {
      NEXT_PUBLIC_API_MOCKING: 'enabled',
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA', // Cloudflare's public test key
      NEXT_DIST_DIR: '.next-e2e',
    },
  },
});
