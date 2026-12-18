import type { Page } from '@playwright/test';
import { DEMO, expect, login, test } from './fixtures';

/** docs/test-plan.md UI-ERR-02 */
async function checkPreview(page: Page) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/login?next=%2Fapp%2Flinks');
  await login(page, DEMO);
  await page.getByRole('main').getByRole('button', { name: 'สร้างลิงก์ใหม่' }).click();
  const dialog = page.getByRole('dialog', { name: 'สร้างลิงก์ใหม่' });
  const alias = dialog.getByLabel('ชื่อลิงก์สั้น (ไม่บังคับ)');
  const preview = dialog.getByTestId('alias-preview');
  const { origin } = new URL(page.url());

  await expect(alias).toHaveAccessibleDescription(/ยาว 3–32 ตัว/);
  await alias.fill('Promo');
  await expect(preview).toHaveText(`ลิงก์สั้น: ${origin}/promo`);
  await expect(dialog.getByRole('status')).toHaveText(`ลิงก์สั้นจะเป็น ${origin}/promo`);

  // The longest alias wraps instead of widening the dialog.
  await alias.fill('W'.repeat(32));
  await expect(preview).toContainText('w'.repeat(32));
  await expect(preview).toBeInViewport({ ratio: 1 });
  for (const el of [preview, dialog]) {
    expect(await el.evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(0);
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);

  // WCAG AA text contrast in the active theme.
  const ratios = await preview.evaluate((el) => {
    const luminance = (color: string) => {
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const bg = luminance(getComputedStyle(el.closest('[role="dialog"]')!).backgroundColor);
    return [el, el.querySelector('span')!].map((node) => {
      const fg = luminance(getComputedStyle(node).color);
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    });
  });
  for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
  await page.screenshot({ path: test.info().outputPath('alias-preview.png') });
}

test('UI-ERR-02: alias preview is lower-case and fits 375px', async ({ page }) => {
  await checkPreview(page);
});

test('UI-ERR-02: alias preview on a phone @mobile', async ({ page }) => {
  await checkPreview(page);
});
