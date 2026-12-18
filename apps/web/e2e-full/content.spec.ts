import type { Page } from '@playwright/test';
import jsQR from 'jsqr';
import { expect, login, test } from '../e2e/fixtures';
import {
  PASSWORD,
  apiToken,
  bearer,
  mailLink,
  newAlias,
  newEmail,
  ownClientIp,
  signIn,
  verifiedUser,
} from './helpers';

/**
 * User content on real pages: XSS (SEC-XSS-01..04, 06, UI-LNK-08), numbers (E2E-05, UI-DB-01),
 * headers (SEC-HDR-02), 375 px layout (UI-RWD-01/03, UI-CH-04) and the QR on a dark page (UI-QR-01).
 */

const DEST = 'http://dest.e2e.test/landing';
const XSS = `<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>`;
const PUBLIC = [
  '/',
  '/login',
  '/register',
  '/privacy',
  '/terms',
  '/auth/forgot-password',
  '/auth/reset-password?token=x',
  '/auth/verify-email?token=x',
];

test.use({ extraHTTPHeaders: ownClientIp });

/** The payload is on the page as text and did not run. */
async function expectInert(page: Page, where: string) {
  expect(await page.evaluate(() => '__xss' in window), where).toBe(false);
  await expect(page.locator('img[src="x"]'), where).toHaveCount(0);
}

test('SEC-XSS markup in names, titles, URLs and referrers is shown as text', async ({
  page,
  request,
}) => {
  const email = newEmail('xss');
  const reg = await request.post('/api/v1/auth/register', {
    data: { email, password: PASSWORD, name: XSS, captchaToken: 'e2e-captcha-token.register' },
  });
  expect(reg.status(), await reg.text()).toBe(201);
  const token = new URL(await mailLink(request, email, 'verify-email')).searchParams.get('token');
  await request.post('/api/v1/auth/verify-email', { data: { token, password: PASSWORD } });

  const headers = bearer(await apiToken(request, { email, password: PASSWORD }));
  const alias = newAlias('xss').toLowerCase();
  const res = await request.post('/api/v1/links', {
    headers,
    data: { originalUrl: `${DEST}?q="><svg/onload=window.__xss=1>`, alias, title: XSS },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { link } = (await res.json()) as { link: { id: string } };
  // A referrer chosen by an attacker: only the host is kept.
  const click = await request.get(`/${alias}`, {
    maxRedirects: 0,
    headers: { Referer: `https://evil.test/${XSS}`, 'User-Agent': 'Mozilla/5.0 Firefox/140.0' },
  });
  expect(click.status()).toBe(302);

  await signIn(page, { email, password: PASSWORD });
  await page.getByRole('button', { name: 'บัญชีของฉัน' }).click();
  await expect(page.getByRole('menu')).toContainText(XSS);
  await expectInert(page, 'account menu');
  await page.keyboard.press('Escape');

  await expect
    .poll(async () => {
      const r = await request.get(`/api/v1/links/${link.id}`, { headers });
      return ((await r.json()) as { link: { clickCount: number } }).link.clickCount;
    })
    .toBe(1);
  await page.goto(`/app/links/${link.id}`);
  await expect(page.getByRole('heading', { level: 1, name: alias })).toBeVisible();
  await expect(page.getByText(XSS, { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'สถิติของลิงก์' })).toContainText('evil.test');
  await expectInert(page, 'link detail');

  await page.goto('/app/links');
  await page.getByLabel('ค้นหาลิงก์').fill('<img src=x');
  await expect(page).toHaveURL(/q=/);
  await expect(page.getByTestId('link-row')).toHaveCount(1);
  await expect(page.getByTestId('link-row')).toContainText(XSS);
  await expectInert(page, 'search results');

  await page.goto('/app');
  await expect(page.getByTestId('top-links')).toContainText(XSS);
  await expectInert(page, 'dashboard top links');
});

test('E2E-05 / UI-DB-01 three clicks: the dashboard shows the numbers of the API', async ({
  page,
  request,
}) => {
  const user = await verifiedUser(request, 'clicks');
  const headers = bearer(await apiToken(request, user));
  const alias = newAlias('clicks').toLowerCase();
  for (const data of [{ originalUrl: DEST, alias }, { originalUrl: DEST }]) {
    const res = await request.post('/api/v1/links', { headers, data });
    expect(res.status(), await res.text()).toBe(201);
  }
  for (let i = 0; i < 3; i += 1) {
    await page.goto(`/${alias}`);
    await expect(page).toHaveURL(DEST);
  }
  // Stats are cached for a short time: wait on the link itself, then read them once.
  await expect
    .poll(async () => {
      const r = await request.get('/api/v1/links?sort=-clickCount', { headers });
      return ((await r.json()) as { items: { clickCount: number }[] }).items[0]!.clickCount;
    })
    .toBe(3);

  const overview = page.waitForResponse((r) => r.url().includes('/api/v1/stats/overview'));
  await signIn(page, user);
  const stats = (await (await overview).json()) as {
    totalClicks: number;
    totalLinks: number;
    activeLinks: number;
    topLinks: { code: string; clicks: number }[];
  };
  expect(stats).toMatchObject({ totalClicks: 3, totalLinks: 2, activeLinks: 2 });
  expect(stats.topLinks[0]).toMatchObject({ code: alias, clicks: 3 });

  const card = (name: RegExp) =>
    page
      .getByTestId('summary-cards')
      .getByRole('heading', { name })
      .locator('xpath=following-sibling::p[1]');
  await expect(card(/^คลิกรวม/)).toHaveText('3');
  await expect(card(/^ลิงก์ทั้งหมด/)).toHaveText('2');
  await expect(card(/^คลิกวันนี้/)).toHaveText('3');
  await expect(page.getByTestId('top-links').getByRole('listitem').first()).toContainText(alias);
  await expect(page.getByTestId('top-links')).toContainText('3 คลิก');
});

test('SEC-HDR-02 every page carries the security headers', async ({ request }) => {
  for (const path of [...PUBLIC, '/app', '/app/links', '/app/settings', '/no/such/page']) {
    // No browser: signed out, /app moves on to /login by itself and would cut off the next page.
    const h = (await request.get(path)).headers();
    const csp = h['content-security-policy'] ?? '';
    expect.soft(csp, path).toContain("frame-ancestors 'none'");
    expect.soft(csp, path).toContain("object-src 'none'");
    expect.soft(csp, path).not.toContain('unsafe-eval');
    expect.soft(h['x-content-type-options'], path).toBe('nosniff');
    // Keeps the ?token= of mail links away from other sites.
    expect.soft(h['referrer-policy'], path).toMatch(/^(no-referrer|strict-origin.*)$/);
  }
});

test('UI-RWD-01/03 no sideways scroll at 375 px, also with very long content', async ({
  page,
  request,
}) => {
  const user = await verifiedUser(request, 'narrow');
  const headers = bearer(await apiToken(request, user));
  const alias = `${newAlias('long').toLowerCase()}xxxxxxxxxxxxxxxxxxxxxxxx`.slice(0, 32);
  const res = await request.post('/api/v1/links', {
    headers,
    data: { originalUrl: `${DEST}?q=${'a'.repeat(1500)}`, alias, title: 'ย'.repeat(100) },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { link } = (await res.json()) as { link: { id: string } };
  await page.goto(`/${alias}`); // one click, so the charts draw

  await page.setViewportSize({ width: 375, height: 812 });
  const check = async (path: string) => {
    await page.goto(path);
    await expect(page.locator('h1, h2').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    const extra = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect.soft(extra, path).toBeLessThanOrEqual(0);
  };
  for (const path of PUBLIC) await check(path);
  await page.goto('/login');
  await login(page, user);
  await expect(page).toHaveURL(/\/app$/);
  for (const path of ['/app', '/app/links', `/app/links/${link.id}`, '/app/settings'])
    await check(path);
});

test('UI-QR-01 / UI-LNK-05 the QR on a dark page can be scanned from the screen', async ({
  page,
  request,
}) => {
  const user = await verifiedUser(request, 'darkqr');
  const headers = bearer(await apiToken(request, user));
  const alias = newAlias('dark').toLowerCase();
  const res = await request.post('/api/v1/links', { headers, data: { originalUrl: DEST, alias } });
  expect(res.status(), await res.text()).toBe(201);
  await page.emulateMedia({ colorScheme: 'dark' });
  await signIn(page, user);
  await page.goto('/app/links');
  await page.getByRole('button', { name: `QR Code ของ ${alias}` }).click();
  const img = page.getByTestId('qr-dialog').getByRole('img');
  await expect(img).toBeVisible();
  const box = (await img.boundingBox())!;
  // With 24 px of the page around it, as a camera sees it.
  const shot = await page.screenshot({
    clip: { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 },
  });
  const px = await page.evaluate(async (b64) => {
    const i = new Image();
    i.src = `data:image/png;base64,${b64}`;
    await i.decode();
    const canvas = Object.assign(document.createElement('canvas'), {
      width: i.width,
      height: i.height,
    });
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(i, 0, 0);
    return { data: [...ctx.getImageData(0, 0, i.width, i.height).data], w: i.width, h: i.height };
  }, shot.toString('base64'));
  expect(jsQR(new Uint8ClampedArray(px.data), px.w, px.h)?.data).toBe(
    new URL(`/${alias}`, page.url()).href,
  );
});
