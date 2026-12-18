import { expect, test } from '@playwright/test';

test.describe('CSP nonce', () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== 'light', 'same for every theme');
  });

  for (const path of [
    '/',
    '/login',
    '/register',
    '/privacy',
    '/terms',
    '/auth/forgot-password',
    '/app/links',
  ]) {
    test(`${path}: one policy, all inline scripts carry its nonce`, async ({ request }) => {
      const res = await request.get(path);
      const policies = res
        .headersArray()
        .filter((h) => h.name.toLowerCase() === 'content-security-policy');
      expect(policies).toHaveLength(1);
      const scriptSrc = policies[0]!.value.split('; ').find((d) => d.startsWith('script-src'))!;
      expect(scriptSrc).not.toContain('unsafe-inline');
      const nonce = /'nonce-([^']+)'/.exec(scriptSrc)![1]!;
      const tags = (await res.text()).match(/<script\b[^>]*>/g)!;
      expect(tags.length).toBeGreaterThan(0);
      expect(tags.filter((t) => !t.includes(`nonce="${nonce}"`))).toEqual([]);
    });
  }

  test('an injected inline script does not run; the page works without violations', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.text().includes('Content Security Policy')) errors.push(m.text());
    });
    await page.goto('/login');
    await expect(page.locator('form')).toBeVisible();
    expect(errors).toEqual([]);

    const ran = await page.evaluate(() => {
      const s = document.createElement('script');
      s.textContent = 'window.__injected = true';
      document.body.append(s);
      return '__injected' in window;
    });
    expect(ran).toBe(false);
  });

  test('the 404 page still renders with the fallback policy', async ({ request }) => {
    const res = await request.get('/admin');
    expect(res.status()).toBe(404);
    expect(res.headers()['content-security-policy']).toContain("script-src 'self' 'unsafe-inline'");
  });
});
