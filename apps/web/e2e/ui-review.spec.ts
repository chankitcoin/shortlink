import type { Page } from '@playwright/test';
import { DEMO, expect, login, test } from './fixtures';

/** Findings of the phase 4 design review: each test guards one of them. */

async function openApp(page: Page, path: string) {
  await page.goto(`/login?next=${encodeURIComponent(path)}`);
  await login(page, DEMO);
}

test.describe('design review, phase 4', () => {
  test('loading placeholders stand out from the page background', async ({ page }) => {
    await openApp(page, '/app');
    await expect(page.getByTestId('summary-cards')).toBeVisible();
    await page.evaluate(() =>
      localStorage.setItem(
        'msw:faults',
        JSON.stringify([{ path: '^/stats/overview$', delayMs: 4_000 }]),
      ),
    );
    await page.reload();
    const loading = page.getByTestId('dashboard-loading');
    await expect(loading).toContainText('กำลังโหลดสถิติ');
    const contrast = await loading
      .locator('[aria-hidden="true"]')
      .first()
      .evaluate((el) => {
        // Painting on a canvas turns any CSS colour syntax into plain RGB.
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
        const [dark, light] = [el, document.body]
          .map((node) => luminance(getComputedStyle(node).backgroundColor))
          .sort((a, b) => a - b);
        return (light! + 0.05) / (dark! + 0.05);
      });
    expect(contrast).toBeGreaterThan(1.25);
  });

  test('the first Tab stop skips to the content', async ({ page }) => {
    await openApp(page, '/app/links');
    await expect(page.getByTestId('link-row')).toHaveCount(20);
    await page.reload();
    await expect(page.getByTestId('link-row')).toHaveCount(20);
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'ข้ามไปที่เนื้อหา' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    expect((await skip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'สร้างลิงก์ใหม่' })).toBeFocused();
  });

  test('the chart has no nameless Tab stop', async ({ page }) => {
    await openApp(page, '/app');
    const chart = page.getByRole('img', { name: /กราฟแท่งคลิกรายวัน/ });
    await expect(chart.locator('.recharts-bar-rectangle path').first()).toBeVisible();
    await expect(chart.locator('[tabindex]:not([tabindex="-1"])')).toHaveCount(0);
  });

  test('links table on a tablet: actions in a menu, room for the destination', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await openApp(page, '/app/links');
    const row = page.getByTestId('link-row').filter({ hasText: 'promo' });
    await expect(row).toBeVisible();
    await expect(row.getByRole('button')).toHaveCount(1);
    expect((await row.getByRole('cell').nth(1).boundingBox())!.width).toBeGreaterThan(220);

    const manage = row.getByRole('button', { name: 'จัดการ promo' });
    const box = (await manage.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await manage.click();
    await page.getByRole('menuitem', { name: 'แก้ไข' }).click();
    await expect(page.getByRole('dialog', { name: 'แก้ไขลิงก์ promo' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(manage).toBeFocused();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    // From 1024px the four buttons are back, each a full 44px target.
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(manage).toBeHidden();
    const buttons = row.getByRole('button');
    await expect(buttons).toHaveCount(4);
    for (const button of await buttons.all()) {
      const size = (await button.boundingBox())!;
      expect(Math.round(Math.min(size.width, size.height))).toBeGreaterThanOrEqual(44);
    }
  });

  test('landing headline leaves no single word on its last line', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const widths = await heading.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = new Map<number, { left: number; right: number }>();
      for (const r of range.getClientRects()) {
        const key = Math.round(r.top);
        const line = lines.get(key);
        lines.set(key, {
          left: Math.min(line?.left ?? r.left, r.left),
          right: Math.max(line?.right ?? r.right, r.right),
        });
      }
      return [...lines.entries()].sort(([a], [b]) => a - b).map(([, l]) => l.right - l.left);
    });
    expect(widths.at(-1)!).toBeGreaterThan(Math.max(...widths) / 2);
  });
});
