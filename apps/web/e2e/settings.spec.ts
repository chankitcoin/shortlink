import type { Page } from '@playwright/test';
import { DEMO, expect, login, test } from './fixtures';

async function openSettings(page: Page) {
  await page.goto('/login?next=%2Fapp%2Fsettings');
  await login(page, DEMO);
  await expect(page.getByRole('heading', { level: 1, name: 'ตั้งค่า' })).toBeVisible();
}

async function confirmDelete(page: Page, password: string) {
  await page.getByLabel('ยืนยันด้วยรหัสผ่าน').fill(password);
  await page.getByRole('button', { name: 'ลบบัญชีของฉัน' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'ลบบัญชีถาวร?' });
  await expect(dialog.getByRole('button', { name: 'ลบบัญชีถาวร' })).toBeDisabled();
  await dialog.getByLabel('พิมพ์คำว่า "ลบ" เพื่อยืนยัน').fill('ลบ');
  await dialog.getByRole('button', { name: 'ลบบัญชีถาวร' }).click();
}

async function deleteFlow(page: Page) {
  await openSettings(page);
  await confirmDelete(page, 'wrong-password');
  const password = page.getByLabel('ยืนยันด้วยรหัสผ่าน');
  await expect(password).toHaveAccessibleDescription('รหัสผ่านไม่ถูกต้อง บัญชียังไม่ถูกลบ');
  await expect(password).toBeFocused();

  await confirmDelete(page, DEMO.password);
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.getByTestId('account-deleted')).toContainText('ลบบัญชีแล้ว');

  // The session is gone and the account can no longer sign in.
  await page.goto('/app');
  await expect(page).toHaveURL(/\/login\?next=%2Fapp$/);
  await login(page, DEMO);
  await expect(page.getByRole('main').getByRole('alert')).toContainText('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
}

test.describe('settings', () => {
  test('account info and theme radios (kept after reload, same as the header menu)', async ({
    page,
  }, testInfo) => {
    await openSettings(page);
    const main = page.getByRole('main');
    await expect(main.getByText(DEMO.email)).toBeVisible();

    const startDark = testInfo.project.use.colorScheme === 'dark';
    const target = startDark ? 'สว่าง' : 'มืด';
    await expect(main.getByRole('radio', { name: 'ตามระบบ' })).toBeChecked();
    await main.getByRole('radio', { name: 'ตามระบบ' }).focus();
    await page.keyboard.press('ArrowDown'); // สว่าง
    if (!startDark) await page.keyboard.press('ArrowDown'); // มืด
    await expect(page.locator('html')).toHaveClass(startDark ? /light/ : /dark/);

    await page.reload();
    await expect(main.getByRole('radio', { name: target })).toBeChecked();
    await expect(page.getByRole('button', { name: `เปลี่ยนธีม (ตอนนี้: ${target})` })).toBeVisible();
  });

  test('delete account: wrong password, then success → landing page', async ({ page }) => {
    await deleteFlow(page);
  });
});

test.describe('settings on a phone @mobile', () => {
  test('44px targets, no horizontal scroll, delete works from the bottom sheet', async ({
    page,
  }) => {
    await openSettings(page);
    const main = page.getByRole('main');
    for (const target of [
      main.locator('label', { hasText: 'มืด' }),
      main.getByRole('button', { name: 'ลบบัญชีของฉัน' }),
      main.getByLabel('ยืนยันด้วยรหัสผ่าน'),
    ]) {
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await deleteFlow(page);
  });
});
