import { expect, test } from '@playwright/test';

/**
 * /:code -> API /api/v1/r/:code rewrite (next.config.ts), through a real `next start`
 * and the fake API in e2e/fake-api.mjs. HTTP only, so it runs once (light project).
 */
test.describe('short link rewrite', () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== 'light', 'HTTP-only checks, one project is enough');
  });

  const get = (request: import('@playwright/test').APIRequestContext, path: string) =>
    request.get(path, { maxRedirects: 0 });

  test('passes 302 + Location through unchanged', async ({ request }) => {
    const res = await get(request, '/abc1234');
    expect(res.status()).toBe(302);
    expect(res.headers()['location']).toBe('https://example.com/landing?utm=e2e');
    expect(res.headers()['x-fake-api-code']).toBe('abc1234');
    // Only the API's own headers: the web CSP from next.config headers() is not stacked on top.
    expect(res.headers()['content-security-policy']).toBeUndefined();
  });

  test('passes 301 for an alias, upper-case code reaches the API', async ({ request }) => {
    const res = await get(request, '/Perm-Alias');
    expect(res.status()).toBe(301);
    expect(res.headers()['location']).toBe('https://example.org/permanent');
  });

  test('passes 410 and 404 with the API body', async ({ request }) => {
    const gone = await get(request, '/gone123');
    expect(gone.status()).toBe(410);
    expect(await gone.text()).toContain('data-fake-api');

    const missing = await get(request, '/nope999');
    expect(missing.status()).toBe(404);
    expect(await missing.text()).toContain('data-fake-api');
  });

  test('forwards the query string (warning page ?go= token)', async ({ request }) => {
    const res = await get(request, '/abc1234?go=tok123');
    expect(res.status()).toBe(302);
    expect(res.headers()['location']).toBe('https://example.net/after-warning?token=tok123');
  });

  test('web routes, reserved words and static files never reach the API', async ({ request }) => {
    for (const path of ['/login', '/register', '/app', '/auth/forgot-password', '/']) {
      const res = await get(request, path);
      expect({ path, api: res.headers()['x-fake-api-code'] }).toEqual({ path, api: undefined });
      expect({ path, status: res.status() }).toEqual({ path, status: 200 });
    }
    const sw = await get(request, '/mockServiceWorker.js');
    expect(sw.status()).toBe(200);
    expect(sw.headers()['x-fake-api-code']).toBeUndefined();

    // Reserved/forbidden words that are not pages get the web 404, not the API.
    for (const path of ['/admin', '/Wallet', '/status', '/favicon.ico', '/_next/nothing.js']) {
      const res = await get(request, path);
      expect({ path, api: res.headers()['x-fake-api-code'] }).toEqual({ path, api: undefined });
      expect({ path, status: res.status() }).toEqual({ path, status: 404 });
    }
  });
});
