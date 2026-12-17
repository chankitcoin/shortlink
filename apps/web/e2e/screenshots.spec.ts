import { DEMO, UNVERIFIED, captchaSolved, expect, login, stubTurnstile, test } from './fixtures';

/**
 * Review screenshots in both themes (desktop + mobile). Not part of the normal run:
 *   SCREENSHOT_DIR=/tmp/shots npx playwright test --grep @screenshots --project=shots
 */
const dir = process.env.SCREENSHOT_DIR ?? 'test-results/screenshots';

test.describe('screenshots @screenshots', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const device of ['desktop', 'mobile'] as const) {
      test(`${theme} ${device}`, async ({ browser }) => {
        const mobile = device === 'mobile';
        const context = await browser.newContext({
          colorScheme: theme,
          viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 860 },
          deviceScaleFactor: mobile ? 2 : 1,
          isMobile: mobile,
          hasTouch: mobile,
          locale: 'th-TH',
        });
        await stubTurnstile(context);
        const page = await context.newPage();
        const shot = (name: string) =>
          page.screenshot({ path: `${dir}/${theme}-${device}-${name}.png`, fullPage: true });

        await page.goto('/login');
        await login(page, { email: DEMO.email, password: 'wrong-password' });
        await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
        await shot('01-login-error');

        await page.goto('/register');
        await page.getByLabel('ชื่อ').fill('สมชาย ใจดี');
        await page.getByLabel('อีเมล').fill('somchai@example.com');
        await page.getByLabel('รหัสผ่าน (อย่างน้อย 10 ตัว)').fill('Strong-pass-2026!');
        await captchaSolved(page);
        await shot('02-register');

        await page.getByRole('button', { name: 'สมัครสมาชิก' }).click();
        await expect(page.getByRole('heading', { name: 'ตรวจอีเมลของคุณ' })).toBeVisible();
        await shot('03-verify-email');

        await page.goto('/auth/reset-password?token=valid-token');
        await page.getByLabel('รหัสผ่านใหม่ (อย่างน้อย 10 ตัว)').fill('short');
        await page.getByRole('button', { name: 'บันทึกรหัสผ่านใหม่' }).click();
        await shot('04-reset-password-errors');

        await page.goto('/login');
        await login(page, UNVERIFIED);
        await expect(page.getByTestId('verify-banner')).toBeVisible();
        await shot('05-app-verify-banner');
        await context.close();
      });
    }
  }
});
