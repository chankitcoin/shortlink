import { expect, test } from '../e2e/fixtures';

/**
 * Submitting before the JavaScript has loaded (slow phone): the browser sends the form itself.
 * With method=get it would put the password in the URL: history, access logs. Found by ZAP (10024).
 * Full stack only: the mocked build draws no form until its service worker runs.
 */

test.describe('no JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  for (const path of ['/register', '/auth/forgot-password']) {
    test(`SEC-FORM-01 ${path} never puts the fields in the URL`, async ({ page }) => {
      await page.goto(path);
      const fields = page.locator('form input[name]');
      await expect(fields.first()).toBeVisible();
      for (const field of await fields.all()) await field.fill('leak-me@example.com');
      const submitted = page.waitForRequest((r) => r.isNavigationRequest());
      await page.locator('form button[type=submit]').click();
      expect((await submitted).url()).not.toContain('leak-me');
      await page.waitForLoadState();
      expect(page.url()).not.toContain('leak-me');
      // Not an error page: the user can just try again.
      await expect(page.locator('form')).toBeVisible();
    });
  }
});

// These two are drawn by JavaScript only (they read the query string), so just the safety net.
for (const path of ['/login', '/auth/reset-password?token=t']) {
  test(`SEC-FORM-01 ${path} posts if the browser ever submits it`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('form')).toHaveAttribute('method', 'post');
  });
}
