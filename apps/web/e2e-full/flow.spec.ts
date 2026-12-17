import { captchaSolved, expect, login, test } from '../e2e/fixtures';
import { FEATURES, PASSWORD, apiToken, bearer, mailLink, newEmail, ownClientIp } from './helpers';

/**
 * E2E-FLOW-01 (test plan §11): sign up → verify email → log in → create a link → redirect
 * → click is counted → link stats. Real web + real API; only captcha, DNS, Safe Browsing and
 * the mailbox are fakes. Steps whose UI/API is not merged yet use the API or are skipped with a
 * note (see FEATURES), and switch over by themselves once the code lands.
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
    await expect(page.getByRole('heading', { name: 'ยืนยันอีเมลสำเร็จ' })).toBeVisible();
  });

  await test.step('log in, session survives a reload', async () => {
    await page.goto('/login');
    await login(page, { email, password: PASSWORD });
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId('verify-banner')).toHaveCount(0);
    await page.reload();
    await expect(page).toHaveURL(/\/app$/);
  });

  let link: { id: string; code: string; shortUrl: string };
  let token = '';
  await test.step('create a link', async () => {
    // Setup and checks without UI use their own API session (see apiToken).
    token = await apiToken(request, { email, password: PASSWORD });
    if (FEATURES.linksUi) {
      // Mind's links page: fill in the URL and create (labels follow the mockup).
      await page.goto('/app/links');
      await page
        .getByRole('button', { name: /สร้างลิงก์/ })
        .first()
        .click();
      await page.getByLabel(/URL|ลิงก์ปลายทาง/).fill(DEST);
      await page.getByRole('button', { name: /^สร้าง/ }).last().click();
      await expect(page.getByText(DEST).first()).toBeVisible();
    } else {
      test.info().annotations.push({
        type: 'interim',
        description: 'หน้า /app/links ยังเป็น ComingSoon: สร้างลิงก์ผ่าน API',
      });
      const res = await request.post('/api/v1/links', {
        headers: bearer(token),
        data: { originalUrl: DEST },
      });
      expect(res.status(), await res.text()).toBe(201);
    }
    const list = await request.get('/api/v1/links', {
      headers: bearer(token),
    });
    expect(list.status()).toBe(200);
    const body = (await list.json()) as { items: Array<typeof link & { originalUrl: string }> };
    const found = body.items.find((l) => l.originalUrl === DEST);
    expect(found).toBeTruthy();
    link = found!;
  });

  await test.step('redirect goes to the destination', async () => {
    await page.goto(`/api/v1/r/${link.code}`);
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
    if (!FEATURES.statsApi) {
      // Not test.skip(): that would mark the steps above as skipped too.
      test.info().annotations.push({
        type: 'pending',
        description: 'GET /links/:id/stats ยังไม่ merge (ภูมิ, ระยะ 3): ข้ามขั้นนี้',
      });
      return;
    }
    const res = await request.get(`/api/v1/links/${link.id}/stats`, {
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
});
