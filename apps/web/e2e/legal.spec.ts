import type { Page } from '@playwright/test';
import { DEMO, expect, login, test } from './fixtures';

const PAGES = [
  { path: '/privacy', title: 'นโยบายความเป็นส่วนตัว' },
  { path: '/terms', title: 'ข้อกำหนดการใช้งาน' },
];

async function openFromFooter(page: Page) {
  for (const { path, title } of PAGES) {
    await page.goto('/');
    await page.getByRole('contentinfo').getByRole('link', { name: title }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  }
}

test('footer opens the legal pages; reloading works too (not taken as a short link)', async ({
  page,
}) => {
  await openFromFooter(page);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: PAGES[1]!.title })).toBeVisible();
});

test('register links open a new tab and keep the form', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('ชื่อ').fill('สมชาย');
  const popup = page.waitForEvent('popup');
  await page.getByRole('main').getByRole('link', { name: PAGES[0]!.title }).click();
  await expect((await popup).getByRole('heading', { level: 1 })).toHaveText(PAGES[0]!.title);
  await expect(page.getByLabel('ชื่อ')).toHaveValue('สมชาย');
});

test('legal pages on a phone: no sideways scroll, 44px links, footer clear of the tabs @mobile', async ({
  page,
}) => {
  await openFromFooter(page);
  for (const { path } of PAGES) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }

  await page.goto('/login?next=%2Fapp%2Flinks');
  await login(page, DEMO);
  await expect(page.getByRole('main').getByText(/หน้า 1 \/ 2/)).toBeVisible();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const link = page.getByRole('contentinfo').getByRole('link', { name: PAGES[1]!.title });
  const tabs = page.getByRole('navigation', { name: 'เมนูหลัก (มือถือ)' });
  const box = (await link.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await expect
    .poll(async () => (await link.boundingBox())!.y + box.height)
    .toBeLessThanOrEqual((await tabs.boundingBox())!.y);
});
