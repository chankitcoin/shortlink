import { expect, test } from '@playwright/test';
import { blockedPage, inactivePage, notFoundPage, warningPage } from '../../api/src/redirect/pages';

/**
 * The API's own redirect pages (apps/api/src/redirect/pages.ts), rendered in a real browser
 * in every project (light, dark, mobile-dark): touch targets and dark-mode tokens.
 */
/** Pages that contain links (429 and 503 have none). */
const pages = {
  warning: warningPage('phish.example.com', '/abc1234?go=tok'),
  notFound: notFoundPage(),
  inactive: inactivePage(),
  blocked: blockedPage(),
};

test.describe('API redirect pages', () => {
  for (const [name, html] of Object.entries(pages)) {
    test(`${name}: every link is at least 44px high (WCAG 2.5.8 needs 24px)`, async ({ page }) => {
      await page.setContent(html);
      const links = page.locator('a');
      expect(await links.count()).toBeGreaterThan(0);
      for (const link of await links.all()) {
        const box = await link.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
      }
    });
  }

  test('warning: "continue" link is a 44px target below the safe button, not overlapping it', async ({
    page,
  }) => {
    await page.setContent(pages.warning);
    const safe = await page.locator('a.btn').boundingBox();
    const cont = page.getByRole('link', { name: /ฉันเข้าใจความเสี่ยง ไปต่อ/ });
    const box = await cont.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.y).toBeGreaterThanOrEqual(safe!.y + safe!.height);
    await expect(cont).toHaveAttribute('href', '/abc1234?go=tok');
  });

  test('card border uses the current token for the colour scheme', async ({ page }) => {
    await page.setContent(pages.notFound);
    const border = await page.locator('main').evaluate((el) => getComputedStyle(el).borderTopColor);
    const dark = test.info().project.use.colorScheme === 'dark';
    // dark: #34446A (tokens.css 222 34% 31%), light: #c9d5e6
    expect(border).toBe(dark ? 'rgb(52, 68, 106)' : 'rgb(201, 213, 230)');
  });
});
