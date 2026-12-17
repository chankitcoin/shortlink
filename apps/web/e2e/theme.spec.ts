import { DEMO, expect, login, test } from './fixtures';

test.describe('theme', () => {
  test('follows the OS setting before first paint (no flash)', async ({ page }, testInfo) => {
    const wantDark = testInfo.project.use.colorScheme === 'dark';
    // Record the <html> class as soon as <body> exists, before React hydrates.
    await page.addInitScript(() => {
      document.addEventListener('readystatechange', () => {
        if (document.readyState === 'interactive') {
          (window as unknown as { __firstClass: string }).__firstClass =
            document.documentElement.className;
        }
      });
    });
    await page.goto('/login');
    const firstClass = await page.evaluate(
      () => (window as unknown as { __firstClass: string }).__firstClass,
    );
    expect(firstClass.includes('dark')).toBe(wantDark);
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).not.toBe('rgb(0, 0, 0)'); // UI-TH-04
    const [r = 0, g = 0, b = 0] = (bg.match(/\d+/g) ?? []).map(Number);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (wantDark) expect(luma).toBeLessThan(60);
    else expect(luma).toBeGreaterThan(200);
  });

  test('toggle has an aria-label, switches and is remembered', async ({ page }, testInfo) => {
    const startDark = testInfo.project.use.colorScheme === 'dark';
    const target = startDark ? 'สว่าง' : 'มืด';
    await page.goto('/login');
    const toggle = page.getByRole('button', { name: /เปลี่ยนธีม/ });
    await expect(toggle).toHaveAttribute('aria-label', /ตอนนี้: ตามระบบ/);

    // Keyboard only (UI-TH-03)
    await toggle.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menuitemradio', { name: target }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('html')).toHaveClass(startDark ? /light/ : /dark/);

    await page.reload();
    await expect(page.locator('html')).toHaveClass(startDark ? /light/ : /dark/);
    await expect(page.getByRole('button', { name: `เปลี่ยนธีม (ตอนนี้: ${target})` })).toBeVisible();
  });
});

test.describe('mobile layout @mobile', () => {
  test('bottom nav with 3 tabs and no horizontal scroll', async ({ page }) => {
    await page.goto('/login');
    await login(page, DEMO);
    const nav = page.getByRole('navigation', { name: 'เมนูหลัก (มือถือ)' });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link')).toHaveText(['ลิงก์', 'สถิติ', 'ตั้งค่า']);
    await nav.getByRole('link', { name: 'ตั้งค่า' }).click();
    await expect(page).toHaveURL(/\/app\/settings$/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
