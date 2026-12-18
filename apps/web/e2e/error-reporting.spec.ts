import { expect, test } from '@playwright/test';

test('an uncaught browser error is reported without URL, query, token or email', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'light', 'same for every theme');
  const token = 'Zk3v9QmW1xTtY7pLr0aBcDeFgHiJkLmNoPqRsTuVwXy';
  const sent: string[] = [];
  // Listen, don't route: the mock API's service worker forwards the request out of route()'s reach.
  page.on('request', (r) => {
    if (r.url().includes('/api/1/envelope/')) sent.push(r.postData() ?? '');
  });
  const response = await page.goto(`/auth/reset-password?token=${token}`);
  // A request event also fires for a report the CSP blocks, so check the page's own policy too.
  const csp = response!.headers()['content-security-policy']!.split('; ');
  expect(csp.find((d) => d.startsWith('connect-src'))).toContain(
    `http://127.0.0.1:${process.env.E2E_FAKE_API_PORT ?? 3199}`,
  );
  await expect(page.locator('form')).toBeVisible();

  // The SDK loads after the page, so throw until the first report arrives.
  await expect(async () => {
    await page.evaluate((t) => {
      setTimeout(() => {
        throw new TypeError(`e2e boom ${Math.random()} for somchai@example.com ${t}`);
      });
    }, token);
    await page.waitForTimeout(300);
    expect(sent.length).toBeGreaterThan(0);
  }).toPass();

  const body = sent.join('\n');
  expect(body).toContain('e2e boom');
  expect(body).toContain('"infer_ip":"never"');
  for (const secret of [token, 'somchai@example.com', '?token', 'Mozilla', '"breadcrumbs"']) {
    expect(body).not.toContain(secret);
  }
});
