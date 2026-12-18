import type { Page } from '@playwright/test';
import { UNVERIFIED, captchaSolved, expect, login, test } from './fixtures';

/** Failed "resend verification email" calls. The stand-in captcha solves itself, like the real one. */
const setFault = (page: Page, on: boolean) =>
  page.evaluate(
    (value) => localStorage.setItem('msw:faults', value),
    JSON.stringify(
      on ? [{ path: '^/auth/resend-verification$', status: 503, code: 'SERVICE_UNAVAILABLE' }] : [],
    ),
  );

function countResends(page: Page) {
  const calls: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/auth/resend-verification')) calls.push(r.url());
  });
  return calls;
}

test('banner: one request per click when sending fails', async ({ page }) => {
  await page.goto('/login');
  await login(page, UNVERIFIED);
  const banner = page.getByTestId('verify-banner');
  await expect(banner).toBeVisible();
  await setFault(page, true);
  const calls = countResends(page);

  await banner.getByRole('button', { name: 'ส่งอีเมลยืนยันอีกครั้ง' }).press('Enter');
  await expect.poll(() => calls.length).toBeGreaterThan(0);
  await page.waitForTimeout(2_000);
  expect(calls).toHaveLength(1);
  await expect(banner.getByRole('alert')).toBeVisible();
  const retry = banner.getByRole('button', { name: 'ลองส่งอีกครั้ง' });
  await expect(retry).toBeFocused();

  await setFault(page, false);
  await page.keyboard.press('Enter');
  await expect(banner.getByRole('status')).toContainText('ส่งแล้ว');
  expect(calls).toHaveLength(2);
});

test('verify-email page: a failed send gets a new captcha and keeps the keyboard place', async ({
  page,
}) => {
  await page.goto('/auth/verify-email');
  await page.getByRole('button', { name: 'ส่งอีเมลอีกครั้ง' }).click();
  await page.getByLabel('อีเมล', { exact: true }).fill('new@example.com');
  await captchaSolved(page);
  await setFault(page, true);
  const used = await page.locator('[data-e2e-turnstile="solved"]').elementHandle();

  const submit = page.getByRole('button', { name: 'ส่งลิงก์ยืนยันใหม่' });
  await submit.press('Enter');
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
  await captchaSolved(page);
  expect(await used!.evaluate((el) => el.isConnected)).toBe(false);
  await expect(submit).toBeFocused();

  await setFault(page, false);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main').getByRole('status')).toContainText('เราได้ส่งลิงก์ใหม่ไปแล้ว');
});
