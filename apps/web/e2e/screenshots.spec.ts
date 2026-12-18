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

        for (const name of ['privacy', 'terms']) {
          await page.goto(`/${name}`);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          await shot(`00-${name}`);
        }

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

        // Phase 3: links, link detail and dashboard (signed in as the verified demo user).
        await page.getByRole('button', { name: 'บัญชีของฉัน' }).click();
        await page.getByRole('menuitem', { name: 'ออกจากระบบ' }).click();
        await page.goto('/login?next=%2Fapp%2Flinks');
        await login(page, DEMO);
        await expect(page.getByRole('main').getByText(/หน้า 1 \/ 2/)).toBeVisible();
        await shot('06-links');

        await page.getByRole('main').getByRole('button', { name: 'สร้างลิงก์ใหม่' }).click();
        const dialog = page.getByRole('dialog', { name: 'สร้างลิงก์ใหม่' });
        await dialog.getByLabel('ลิงก์ปลายทาง').fill('https://phish.example.com/login');
        await dialog.getByLabel('ชื่อลิงก์สั้น (ไม่บังคับ)').fill('promo');
        await dialog.getByRole('button', { name: 'สร้างลิงก์' }).click();
        await expect(dialog.getByLabel('ลิงก์ปลายทาง')).toHaveAttribute('aria-invalid', 'true');
        await page.screenshot({ path: `${dir}/${theme}-${device}-07-create-error.png` });
        await page.keyboard.press('Escape');

        await page.goto('/app/links?q=promo');
        await page.getByRole('main').getByRole('link', { name: 'promo', exact: true }).click();
        await expect(page.getByRole('img', { name: /กราฟแท่งคลิกรายวัน/ })).toBeVisible();
        await shot('08-link-detail');

        await page.goto('/app');
        await expect(page.getByRole('img', { name: /กราฟแท่งคลิกรายวัน/ })).toBeVisible();
        await shot('09-dashboard');
        await page
          .getByRole('img', { name: /กราฟแท่งคลิกรายวัน/ })
          .locator('.recharts-bar-rectangle')
          .nth(-3)
          .hover();
        await page.screenshot({ path: `${dir}/${theme}-${device}-10-chart-tooltip.png` });

        await page.goto('/app/settings');
        await expect(page.getByRole('heading', { level: 1, name: 'ตั้งค่า' })).toBeVisible();
        await shot('11-settings');
        await page.getByLabel('ยืนยันด้วยรหัสผ่าน').fill('wrong-password');
        await page.getByRole('button', { name: 'ลบบัญชีของฉัน' }).click();
        const confirm = page.getByRole('alertdialog');
        await confirm.getByRole('textbox').fill('ลบ');
        await page.screenshot({ path: `${dir}/${theme}-${device}-12-delete-dialog.png` });
        await confirm.getByRole('button', { name: 'ลบบัญชีถาวร' }).click();
        await expect(page.getByText('รหัสผ่านไม่ถูกต้อง บัญชียังไม่ถูกลบ')).toBeVisible();
        await shot('13-delete-wrong-password');
        await page.getByLabel('ยืนยันด้วยรหัสผ่าน').fill(DEMO.password);
        await page.getByRole('button', { name: 'ลบบัญชีของฉัน' }).click();
        await confirm.getByRole('textbox').fill('ลบ');
        await confirm.getByRole('button', { name: 'ลบบัญชีถาวร' }).click();
        await expect(page.getByTestId('account-deleted')).toBeVisible();
        await shot('14-account-deleted');
        await context.close();
      });
    }
  }
});
