import type { BrowserContext, Cookie, Page } from '@playwright/test';
import { expect, login, test } from '../e2e/fixtures';
import { ownClientIp, registerUser } from './helpers';

/**
 * E2E-11 / E2E-11b (test plan §11.6, decision §11.7 no. 3): refresh token rotation across tabs.
 * Real web + real API. The server lets a just-rotated refresh token be used again for 10 s
 * (two tabs refreshing together); later reuse is theft and ends the session everywhere.
 */

test.use({ extraHTTPHeaders: ownClientIp });

const REFRESH = '**/api/v1/auth/refresh';
const GRACE_MS = 10_000;

const refreshCookie = async (context: BrowserContext): Promise<Cookie> => {
  const c = (await context.cookies()).find((x) => x.name === 'refresh_token');
  expect(c, 'refresh_token cookie').toBeTruthy();
  return c!;
};

async function expectSignedIn(page: Page) {
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText('กำลังตรวจสอบการเข้าสู่ระบบ')).toHaveCount(0);
}

async function expectSignedOut(page: Page) {
  await expect(page).toHaveURL(/\/login/);
}

/** Logs in on the first tab and opens /app in a second one (same browser, same cookie jar). */
async function twoTabs(
  context: BrowserContext,
  page: Page,
  request: Parameters<typeof registerUser>[0],
) {
  const user = await registerUser(request, 'tabs');
  await page.goto('/login');
  await login(page, user);
  await expectSignedIn(page);
  const tab2 = await context.newPage();
  await tab2.goto('/app');
  await expectSignedIn(tab2);
  return tab2;
}

test('E2E-11 two tabs refreshing with the same token both stay signed in', async ({
  context,
  page,
  request,
}) => {
  const tab2 = await twoTabs(context, page, request);

  // Hold both refresh requests until both are in flight, so they carry the same cookie:
  // one rotates the token, the other uses it again inside the grace window.
  const held: Array<() => Promise<void>> = [];
  const shared = await refreshCookie(context);
  let release!: () => void;
  const bothIn = new Promise<void>((r) => (release = r));
  await context.route(REFRESH, async (route) => {
    held.push(() => route.continue());
    if (held.length === 2) release();
    await bothIn;
    await held.shift()!();
  });
  const statuses: number[] = [];
  context.on('response', (res) => {
    if (res.url().endsWith('/api/v1/auth/refresh')) statuses.push(res.status());
  });

  await Promise.all([page.reload(), tab2.reload()]);
  await expectSignedIn(page);
  await expectSignedIn(tab2);
  // Counted by the E2E server, so it is the cookie that was really sent, in every browser.
  const arrived = await request.get(
    `${process.env.E2E_MAIL_URL}/refreshes?token=${encodeURIComponent(shared.value)}`,
  );
  expect(await arrived.json(), 'both tabs sent the same refresh token').toEqual({ count: 2 });
  await expect.poll(() => statuses).toEqual([200, 200]);

  // The session is still usable afterwards, one tab at a time.
  await context.unroute(REFRESH);
  await page.reload();
  await expectSignedIn(page);
  await tab2.reload();
  await expectSignedIn(tab2);
});

test('E2E-11b reusing a rotated token after 10 s signs every tab out', async ({
  context,
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const tab2 = await twoTabs(context, page, request);

  const old = await refreshCookie(context);
  await page.reload(); // rotates `old`
  await expectSignedIn(page);
  const current = await refreshCookie(context);
  expect(current.value).not.toBe(old.value);

  await page.waitForTimeout(GRACE_MS + 1_000);

  // Replay the rotated token, as someone who copied it would.
  await context.addCookies([old]);
  await page.reload();
  await expectSignedOut(page);

  // Even with the newest legitimate token, the other tab's session is gone too.
  await context.addCookies([current]);
  await tab2.reload();
  await expectSignedOut(tab2);
});
