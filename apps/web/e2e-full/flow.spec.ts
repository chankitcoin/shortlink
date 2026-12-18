import { captchaSolved, confirmEmail, expect, login, test } from '../e2e/fixtures';
import {
  PASSWORD,
  apiToken,
  bearer,
  expectTheme,
  mailLink,
  newEmail,
  ownClientIp,
} from './helpers';

/**
 * E2E-FLOW-01 (test plan §11): sign up → verify email → log in → create a link → redirect
 * → click is counted → link stats. Real web + real API; only captcha, DNS, Safe Browsing and
 * the mailbox are fakes. The API is only used to look up ids and to check numbers behind the UI.
 */

/** Served by the E2E server (see playwright.fullstack.config.ts host-resolver-rules). */
const DEST = 'http://dest.e2e.test/landing?from=e2e';

test.describe.configure({ mode: 'serial' });
test.use({ extraHTTPHeaders: ownClientIp });

test('E2E-FLOW-01 sign up → link → redirect → stats', async ({ page, request }) => {
  const email = newEmail('flow');

  await test.step('sign up', async () => {
    await page.goto('/register');
    await page.getByLabel('ชื่อ').fill('ผู้ทดสอบ E2E');
    await page.getByLabel('อีเมล').fill(email);
    await page.getByLabel('รหัสผ่าน (อย่างน้อย 10 ตัว)').fill(PASSWORD);
    await captchaSolved(page);
    await page.getByRole('button', { name: 'สมัครสมาชิก' }).click();
    await expect(page).toHaveURL(/\/auth\/verify-email$/);
    await expect(page.getByRole('heading', { name: 'ตรวจอีเมลของคุณ' })).toBeVisible();
  });

  await test.step('verify email from the mail link', async () => {
    const link = await mailLink(request, email, 'verify-email');
    expect(new URL(link).pathname).toBe('/auth/verify-email');
    await page.goto(link);
    await confirmEmail(page, PASSWORD);
    await expect(page.getByRole('heading', { name: 'ยืนยันอีเมลสำเร็จ' })).toBeVisible();
  });

  await test.step('log in, session survives a reload', async () => {
    await page.goto('/login');
    await login(page, { email, password: PASSWORD });
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId('verify-banner')).toHaveCount(0);
    await page.reload();
    await expect(page).toHaveURL(/\/app$/);
    await expectTheme(page);
  });

  let link: { id: string; code: string; shortUrl: string };
  let token = '';
  await test.step('create a link', async () => {
    // Lookups and checks behind the UI use their own API session (see apiToken).
    token = await apiToken(request, { email, password: PASSWORD });
    await page.goto('/app/links');
    await page.getByRole('button', { name: 'สร้างลิงก์ใหม่' }).click();
    const dialog = page.getByRole('dialog', { name: 'สร้างลิงก์ใหม่' });
    await dialog.getByLabel('ลิงก์ปลายทาง').fill(DEST);
    await dialog.getByRole('button', { name: 'สร้างลิงก์' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('links-notice')).toContainText(/สร้างลิงก์ \S+ แล้ว/);
    const list = await request.get('/api/v1/links', {
      headers: bearer(token),
    });
    expect(list.status()).toBe(200);
    const body = (await list.json()) as { items: Array<typeof link & { originalUrl: string }> };
    const found = body.items.find((l) => l.originalUrl === DEST);
    expect(found).toBeTruthy();
    link = found!;
  });

  await test.step('the short URL redirects to the destination', async () => {
    // What a user copies: APP_URL/:code, served by the web's /:code rewrite to the API (#11).
    expect(link.shortUrl).toBe(new URL(`/${link.code}`, test.info().project.use.baseURL).href);
    await page.goto(link.shortUrl);
    await expect(page).toHaveURL(DEST);
    await expect(page.getByRole('heading', { name: 'dest-e2e-landing' })).toBeVisible();
  });

  await test.step('the click is counted', async () => {
    await expect
      .poll(
        async () => {
          const res = await request.get(`/api/v1/links/${link.id}`, {
            headers: bearer(token),
          });
          expect(res.status()).toBe(200);
          return ((await res.json()) as { link: { clickCount: number } }).link.clickCount;
        },
        { timeout: 20_000 },
      )
      .toBe(1);
  });

  await test.step('link stats show the click', async () => {
    // from/to are required (ARCHITECTURE §5): Asia/Bangkok days, yesterday..today covers midnight.
    const day = (ms: number) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(ms));
    const range = `from=${day(Date.now() - 86_400_000)}&to=${day(Date.now())}`;
    const res = await request.get(`/api/v1/links/${link.id}/stats?${range}`, {
      headers: bearer(token),
    });
    expect(res.status(), await res.text()).toBe(200);
    const stats = (await res.json()) as Record<string, Array<{ key: string; count: number }>>;
    // ARCHITECTURE §10.1: breakdowns are arrays of {key, count}. One click from a local IP.
    for (const k of ['byCountry', 'byDevice', 'byBrowser', 'byReferrer']) {
      expect(Array.isArray(stats[k]), k).toBe(true);
      expect(
        stats[k]!.reduce((n, r) => n + r.count, 0),
        k,
      ).toBe(1);
    }
    expect(stats.byCountry).toEqual([{ key: 'ZZ', count: 1 }]);
  });

  await test.step('link page shows the click and the stats', async () => {
    await page.goto(`/app/links/${link.id}`);
    await expect(page.getByRole('heading', { level: 1, name: link.code })).toBeVisible();
    await expect(page.getByTestId('short-url')).toHaveText(link.shortUrl);
    const total = page
      .locator('dt', { hasText: 'คลิกทั้งหมด' })
      .locator('xpath=following-sibling::dd');
    await expect(total).toHaveText('1');
    const stats = page.getByRole('region', { name: 'สถิติของลิงก์' });
    const country = stats
      .locator('div', { has: page.getByRole('heading', { name: 'ประเทศ' }) })
      .last();
    await expect(country.getByRole('listitem')).toHaveCount(1);
    await expect(country.getByRole('listitem')).toContainText('ไม่ทราบ');
    await expect(country.getByRole('listitem')).toContainText('100%');
  });
});
