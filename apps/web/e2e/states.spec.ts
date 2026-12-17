import type { Page, TestInfo } from '@playwright/test';
import { DEMO, expect, login, test } from './fixtures';

/**
 * Real error and loading states: the MSW worker reads faults from localStorage (src/mocks/faults.ts)
 * and answers matching calls slowly or with HTTP 500. Screenshots go to test-results/screenshots.
 */
const dir = process.env.SCREENSHOT_DIR ?? 'test-results/screenshots';
const FAULTS_KEY = 'msw:faults';
/** Long enough to screenshot the loading state; each test waits for it to finish before going on. */
const SLOW = 4_000;

type Fault = { path: string; method?: string; delayMs?: number; status?: number };

async function setFaults(page: Page, faults: Fault[]) {
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
    FAULTS_KEY,
    JSON.stringify(faults),
  ] as const);
}

const shot = (page: Page, info: TestInfo, name: string) =>
  page.screenshot({ path: `${dir}/${info.project.name}-states-${name}.png`, fullPage: true });

test.describe('error and loading states', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login?next=%2Fapp%2Flinks');
    await login(page, DEMO);
    await expect(page.getByRole('heading', { name: 'ลิงก์ของฉัน' })).toBeVisible();
  });

  test.afterEach(async ({ page }) => {
    await setFaults(page, []).catch(() => undefined);
  });

  test('links list: loading skeleton, 500 error, retry recovers', async ({ page }, info) => {
    const main = page.getByRole('main');
    await setFaults(page, [{ path: '^/links$', method: 'GET', delayMs: SLOW }]);
    await page.reload();
    await expect(main.getByTestId('links-loading')).toBeVisible();
    await shot(page, info, '01-links-loading');
    await expect(main.getByTestId('link-row')).toHaveCount(20, { timeout: 15_000 });

    await setFaults(page, [{ path: '^/links$', method: 'GET', status: 500 }]);
    await page.reload();
    const error = main.getByTestId('links-error');
    await expect(error).toContainText('โหลดรายการลิงก์ไม่สำเร็จ: เกิดข้อผิดพลาดในระบบ');
    await shot(page, info, '02-links-error');

    await setFaults(page, []);
    await error.getByRole('button', { name: 'ลองใหม่' }).click();
    await expect(main.getByTestId('link-row')).toHaveCount(20);
  });

  test('dashboard: loading skeleton, 500 error, retry recovers', async ({ page }, info) => {
    const main = page.getByRole('main');
    await setFaults(page, [{ path: '^/stats/overview$', delayMs: SLOW }]);
    await page.goto('/app');
    await expect(main.getByTestId('dashboard-loading')).toBeVisible();
    await shot(page, info, '03-dashboard-loading');
    await expect(main.getByTestId('summary-cards')).toBeVisible({ timeout: 15_000 });

    await setFaults(page, [{ path: '^/stats/overview$', status: 500 }]);
    await page.reload();
    const error = main.getByTestId('dashboard-error');
    await expect(error).toContainText('โหลดสถิติไม่สำเร็จ');
    await shot(page, info, '04-dashboard-error');

    await setFaults(page, []);
    await error.getByRole('button', { name: 'ลองใหม่' }).click();
    await expect(main.getByRole('img', { name: /กราฟแท่งคลิกรายวัน/ })).toBeVisible();
  });

  test('link detail: loading, 500 on link and on stats, retry recovers', async ({ page }, info) => {
    const main = page.getByRole('main');
    await main.getByRole('link', { name: 'promo', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'promo' })).toBeVisible();
    const url = page.url();

    await setFaults(page, [{ path: '^/links/[^/]+$', method: 'GET', delayMs: SLOW }]);
    await page.reload();
    await expect(main.getByTestId('link-loading')).toBeVisible();
    await shot(page, info, '05-detail-loading');
    await expect(page.getByRole('heading', { level: 1, name: 'promo' })).toBeVisible({
      timeout: 15_000,
    });

    await setFaults(page, [{ path: '^/links/[^/]+$', method: 'GET', status: 500 }]);
    await page.reload();
    const error = main.getByTestId('link-error');
    await expect(error).toContainText('เกิดข้อผิดพลาดในระบบ');
    await shot(page, info, '06-detail-error');

    await setFaults(page, [{ path: '^/links/[^/]+/stats$', status: 500 }]);
    await error.getByRole('button', { name: 'ลองใหม่' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'promo' })).toBeVisible();
    const statsError = main.getByTestId('stats-error');
    await expect(statsError).toContainText('โหลดสถิติไม่สำเร็จ');
    await shot(page, info, '07-detail-stats-error');

    await setFaults(page, []);
    await statsError.getByRole('button', { name: 'ลองใหม่' }).click();
    await expect(main.getByRole('img', { name: /กราฟแท่งคลิกรายวัน/ })).toBeVisible();
    expect(page.url()).toBe(url);
  });

  test('QR dialog: loading, 500 error, retry shows the image', async ({ page }, info) => {
    const main = page.getByRole('main');
    await main.getByLabel('ค้นหาลิงก์').fill('promo');
    await expect(main.getByTestId('link-row')).toHaveCount(1);
    await setFaults(page, [{ path: '^/links/[^/]+/qr$', delayMs: SLOW }]);
    await main.getByRole('button', { name: 'QR Code ของ promo' }).click();
    const dialog = page.getByTestId('qr-dialog');
    await expect(dialog.getByRole('status')).toContainText('กำลังโหลด QR Code');
    const downloads = dialog.getByRole('button', { name: /ดาวน์โหลด QR Code/ });
    await expect(downloads).toHaveCount(0);
    await shot(page, info, '08-qr-loading');
    await expect(dialog.getByRole('img', { name: /QR/ })).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('Escape');

    await setFaults(page, [{ path: '^/links/[^/]+/qr$', status: 500 }]);
    await main.getByRole('button', { name: 'QR Code ของ promo' }).click();
    await expect(dialog.getByRole('button', { name: 'ลองใหม่' })).toBeVisible();
    await expect(dialog.getByTestId('qr-error')).toContainText('เกิดข้อผิดพลาดในระบบ');
    // Nothing to download while the QR failed: only the error and "ลองใหม่".
    await expect(downloads).toHaveCount(0);
    await shot(page, info, '09-qr-error');

    await setFaults(page, []);
    await dialog.getByRole('button', { name: 'ลองใหม่' }).click();
    await expect(dialog.getByRole('img', { name: /QR/ })).toBeVisible();
    await expect(downloads).toHaveCount(2);
    await expect(dialog.getByRole('button', { name: 'ดาวน์โหลด QR Code แบบ PNG' })).toBeEnabled();
    await expect(dialog.getByRole('button', { name: 'ดาวน์โหลด QR Code แบบ SVG' })).toBeEnabled();
  });
});

test.describe('touch targets @mobile', () => {
  test('link names and short codes are at least 44px on mobile', async ({ page }) => {
    await page.goto('/login?next=%2Fapp');
    await login(page, DEMO);
    const top = page.getByTestId('top-links').getByRole('link');
    await expect(top.first()).toBeVisible();
    for (const box of await Promise.all((await top.all()).map((l) => l.boundingBox()))) {
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
    }

    await page.goto('/app/links?q=cv');
    const code = page.getByTestId('link-card').getByRole('link', { name: 'cv', exact: true });
    const box = (await code.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  });
});
