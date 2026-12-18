import { defineConfig, devices } from '@playwright/test';

/**
 * Full-stack E2E: real Next build + real NestJS API (no MSW).
 * The API runs from apps/api/test/e2e-server/server.ts on private in-memory MongoDB/Redis
 * (CI: the workflow's Redis) with fake captcha, DNS, Safe Browsing and mailbox, so nothing
 * here touches production, real data or outside services. See docs/E2E.md.
 */
const webPort = Number(process.env.E2E_FULL_WEB_PORT ?? 3101);
const apiPort = Number(process.env.E2E_API_PORT ?? 4100);
const mailPort = Number(process.env.E2E_MAIL_PORT ?? 4101);
const httpUrl = `http://127.0.0.1:${webPort}`;
// E2E_HTTPS=1 puts a local HTTPS proxy in front of the web (needed by WebKit, see tls-proxy.mjs).
const tlsPort = process.env.E2E_HTTPS === '1' ? Number(process.env.E2E_TLS_PORT ?? 3102) : null;
const webUrl = tlsPort ? `https://127.0.0.1:${tlsPort}` : httpUrl;
const channel = process.env.PW_CHANNEL || undefined;

process.env.E2E_MAIL_URL = `http://127.0.0.1:${mailPort}`;
process.env.E2E_API_URL = `http://127.0.0.1:${apiPort}`;

const PIXEL = devices['Pixel 7'];
type Browser = 'chromium' | 'firefox' | 'webkit';

/**
 * The main flows again, so that together with the default light desktop project every theme x size
 * pair runs on the real API. Chromium: in the required e2e job. Firefox and WebKit: nightly only.
 */
const pairs = (browser: Browser, desktop: object) => {
  // Firefox has no mobile emulation: a phone-sized touch screen is the closest it gets.
  const phones = {
    chromium: PIXEL,
    webkit: devices['iPhone 15'],
    firefox: { ...desktop, viewport: PIXEL.viewport, hasTouch: true },
  };
  const prefix = browser === 'chromium' ? '' : `${browser}-`;
  return (
    [
      ['dark-desktop', 'dark', desktop],
      ['light-mobile', 'light', phones[browser]],
      ['dark-mobile', 'dark', phones[browser]],
    ] as const
  ).map(([name, colorScheme, device]) => ({
    name: `${prefix}${name}`,
    testMatch: /\/(flow|account|links)\.spec\.ts$/,
    use: { ...device, colorScheme },
  }));
};

/**
 * E2E_BROWSERS=firefox,webkit adds those browsers (see .github/workflows/browsers.yml). They have no
 * --host-resolver-rules, so everything except the app itself goes to the E2E server as a proxy:
 * it answers for dest.e2e.test, and no request can reach the internet.
 */
const otherBrowsers = (process.env.E2E_BROWSERS ?? '')
  .split(',')
  .map((b) => b.trim())
  .filter(Boolean)
  .flatMap((name) => {
    if (name !== 'firefox' && name !== 'webkit') throw new Error(`E2E_BROWSERS: unknown ${name}`);
    const desktop = devices[name === 'firefox' ? 'Desktop Firefox' : 'Desktop Safari'];
    const proxy = { server: `http://127.0.0.1:${mailPort}`, bypass: '127.0.0.1' };
    return [{ name, use: desktop }, ...pairs(name, desktop)].map((project) => ({
      ...project,
      use: { ...project.use, proxy },
    }));
  });

const chromium = {
  channel,
  // Link destinations (http://dest.e2e.test/...) land on the E2E server, never the internet.
  launchOptions: { args: [`--host-resolver-rules=MAP dest.e2e.test 127.0.0.1:${mailPort}`] },
};

export default defineConfig({
  testDir: './e2e-full',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  outputDir: 'test-results/fullstack',
  use: {
    baseURL: webUrl,
    ignoreHTTPSErrors: tlsPort !== null, // a throw-away self-signed certificate
    trace: 'retain-on-failure',
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
  },
  projects: [
    ...otherBrowsers,
    ...[
      { name: 'fullstack', use: devices['Desktop Chrome'] },
      ...pairs('chromium', devices['Desktop Chrome']),
    ].map((project) => ({ ...project, use: { ...project.use, ...chromium } })),
  ],
  webServer: [
    {
      command: 'npx ts-node --transpile-only test/e2e-server/server.ts',
      cwd: '../api',
      url: `http://127.0.0.1:${apiPort}/api/v1/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      // SIGTERM lets the server stop its in-memory MongoDB/Redis instead of leaving them behind.
      gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 },
      env: {
        E2E_API_PORT: String(apiPort),
        E2E_MAIL_PORT: String(mailPort),
        E2E_WEB_URL: webUrl,
      },
    },
    {
      command: `npx next build && npx next start -p ${webPort} -H 127.0.0.1`,
      url: `${httpUrl}/login`,
      timeout: 300_000,
      reuseExistingServer: false,
      env: {
        API_URL: `http://127.0.0.1:${apiPort}`,
        NEXT_PUBLIC_API_MOCKING: 'disabled',
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA', // Cloudflare's public test key
        NEXT_DIST_DIR: '.next-e2e-full',
      },
    },
    ...(tlsPort
      ? [
          {
            command: 'node e2e-full/tls-proxy.mjs',
            port: tlsPort,
            reuseExistingServer: false,
            env: { TLS_PORT: String(tlsPort), TARGET_PORT: String(webPort) },
          },
        ]
      : []),
  ],
});
