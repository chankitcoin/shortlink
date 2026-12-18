import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { confirmEmail, expect, test } from '../e2e/fixtures';
import {
  apiToken,
  bearer,
  mailLink,
  newAlias,
  ownClientIp,
  registerUser,
  safeBrowsing,
  signIn,
  verifiedUser,
} from './helpers';

/**
 * axe on every page and main state, in Light/Dark x desktop/mobile (test plan §4.1, §6:
 * no serious or critical WCAG A/AA violation). Lesser ones are attached to the report.
 */

const DEST = 'http://dest.e2e.test/landing';
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const VIEWPORTS = {
  desktop: { width: 1280, height: 860 },
  mobile: { width: 390, height: 844 },
};

test.use({ extraHTTPHeaders: ownClientIp, contextOptions: { reducedMotion: 'reduce' } });
// Dozens of scans per test: about 1 min each in CI, several on a busy machine.
test.describe.configure({ timeout: 600_000 });

/** Scans the page as it is now in all four combinations. Soft: one run lists every problem. */
async function scan(page: Page, state: string, disableRules: string[] = []) {
  for (const [device, viewport] of Object.entries(VIEWPORTS)) {
    await page.setViewportSize(viewport);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      // Colours fade on a theme change; measure the final ones.
      await page.evaluate(async () => {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const finite = document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
        await Promise.allSettled(finite.map((a) => a.finished));
      });
      const { violations } = await new AxeBuilder({ page })
        .withTags(WCAG)
        .disableRules(disableRules)
        .analyze();
      const name = `${state} [${device} ${colorScheme}]`;
      const lines = violations.map(
        (v) =>
          `${v.impact} ${v.id}: ${v.nodes.map((n) => `${n.target.join(' ')} (${n.any[0]?.message ?? v.help})`).join('; ')}`,
      );
      if (lines.length) await test.info().attach(name, { body: lines.join('\n') });
      const bad = lines.filter((l) => /^(serious|critical) /.test(l));
      expect.soft(bad, name).toEqual([]);
    }
  }
  await page.setViewportSize(VIEWPORTS.desktop);
}

test('A11Y-01 public pages', async ({ page }) => {
  for (const path of [
    '/',
    '/login',
    '/register',
    '/privacy',
    '/terms',
    '/auth/forgot-password',
    '/auth/reset-password',
    '/auth/reset-password?token=not-a-real-token',
    '/auth/verify-email',
    '/auth/verify-email?token=not-a-real-token',
    '/no/such/page',
  ]) {
    await page.goto(path);
    await expect(page.locator('h1, h2').first()).toBeVisible();
    await scan(page, path);
  }
  await page.goto('/login');
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
  await expect(page.locator('[aria-invalid="true"]').first()).toBeVisible();
  await scan(page, '/login with field errors');
});

test('A11Y-02 signed-in pages and dialogs', async ({ page, request }) => {
  const user = await verifiedUser(request, 'a11y');
  const headers = bearer(await apiToken(request, user));
  await signIn(page, user);
  await page.goto('/app/links');
  await expect(page.getByTestId('links-empty')).toBeVisible();
  await scan(page, '/app/links empty');

  const alias = newAlias('axe').toLowerCase();
  const res = await request.post('/api/v1/links', {
    headers,
    data: { originalUrl: DEST, alias, title: 'โปรโมชัน' },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { link } = (await res.json()) as { link: { id: string } };
  const off = await request.post('/api/v1/links', { headers, data: { originalUrl: DEST } });
  const offId = ((await off.json()) as { link: { id: string } }).link.id;
  await request.patch(`/api/v1/links/${offId}`, { headers, data: { isActive: false } });
  // One click, so charts and breakdowns have data.
  await page.goto(`/${alias}`);
  await expect(page).toHaveURL(DEST);

  await page.goto('/app');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await scan(page, '/app');

  await page.goto('/app/links');
  await expect(page.getByTestId('link-row')).toHaveCount(2);
  await scan(page, '/app/links');

  await page.getByRole('button', { name: 'บัญชีของฉัน' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  // The open menu (Radix, modal) hides the page behind it with aria-hidden but leaves its links in
  // the DOM, which axe reports although the keyboard cannot reach them. Check that directly instead.
  await scan(page, 'account menu', ['aria-hidden-focus']);
  for (const key of ['Tab', 'Shift+Tab', 'Tab']) {
    await page.keyboard.press(key);
    expect(
      await page.evaluate(() => !document.activeElement?.closest('[aria-hidden="true"]')),
      `focus after ${key} stays out of the hidden page`,
    ).toBe(true);
    await expect(page.getByRole('menu')).toBeVisible();
  }
  await page.keyboard.press('Escape');

  for (const [button, role] of [
    ['สร้างลิงก์ใหม่', 'dialog'],
    [`แก้ไข ${alias}`, 'dialog'],
    [`QR Code ของ ${alias}`, 'dialog'],
    [`ลบ ${alias}`, 'alertdialog'],
  ] as const) {
    await page.getByRole('button', { name: button, exact: true }).click();
    await expect(page.getByRole(role)).toBeVisible();
    if (button.startsWith('QR')) await expect(page.getByRole(role).getByRole('img')).toBeVisible();
    await scan(page, `dialog: ${button.replace(alias, 'X')}`);
    await page.keyboard.press('Escape');
    await expect(page.getByRole(role)).toBeHidden();
  }

  await page.goto(`/app/links/${link.id}`);
  await expect(page.getByRole('heading', { level: 1, name: alias })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await scan(page, '/app/links/[id]');

  await page.goto('/app/settings');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await scan(page, '/app/settings');
  await page.getByRole('button', { name: 'ลบบัญชีของฉัน' }).click();
  await expect(page.locator('[aria-invalid="true"]')).toBeVisible();
  await scan(page, '/app/settings with a field error');
  await page.getByLabel('ยืนยันด้วยรหัสผ่าน').fill('not-submitted');
  await page.getByRole('button', { name: 'ลบบัญชีของฉัน' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await scan(page, 'dialog: delete account');
});

test('A11Y-03 unverified banner', async ({ page, request }) => {
  await signIn(page, await registerUser(request, 'a11y-unverified'));
  await expect(page.getByTestId('verify-banner')).toBeVisible();
  await scan(page, '/app unverified');
  await page.goto('/app/links');
  await expect(page.getByText('ยืนยันอีเมลก่อนจึงจะสร้างลิงก์ได้')).toBeVisible();
  await scan(page, '/app/links unverified');
});

test('A11Y-04 redirect pages served by the API', async ({ page, request }) => {
  const user = await verifiedUser(request, 'a11y-pages');
  const headers = bearer(await apiToken(request, user));
  const create = async () => {
    const res = await request.post('/api/v1/links', { headers, data: { originalUrl: DEST } });
    expect(res.status(), await res.text()).toBe(201);
    return ((await res.json()) as { link: { id: string; code: string } }).link;
  };
  const visit = async (code: string, status: number, state: string) => {
    expect((await page.goto(`/${code}`))!.status(), state).toBe(status);
    await scan(page, state);
  };

  await visit(newAlias('none'), 404, 'redirect 404');
  const off = await create();
  await request.patch(`/api/v1/links/${off.id}`, { headers, data: { isActive: false } });
  await visit(off.code, 410, 'redirect 410 disabled');
  try {
    await safeBrowsing(request, 'down');
    const { code } = await create();
    await visit(code, 200, 'redirect warning');
    await safeBrowsing(request, 'unsafe');
    await request.post(`${process.env.E2E_MAIL_URL}/safety-recheck`);
    await visit(code, 410, 'redirect 410 blocked');
  } finally {
    await safeBrowsing(request, 'up');
  }
});

test('A11Y-05 verify email: the password form and every answer to it', async ({
  page,
  request,
}) => {
  const user = await registerUser(request, 'a11y-verify');
  const password = page.getByLabel('รหัสผ่านที่ตั้งตอนสมัคร');
  const success = page.getByRole('heading', { name: 'ยืนยันอีเมลสำเร็จ' });

  await page.goto(await mailLink(request, user.email, 'verify-email'));
  await expect(password).toBeVisible();
  await scan(page, 'verify email: form');

  await page.getByRole('button', { name: 'ยืนยันอีเมล', exact: true }).click();
  await expect(password).toHaveAttribute('aria-invalid', 'true');
  await scan(page, 'verify email: no password');

  await confirmEmail(page, 'not-the-password');
  await expect(password).toHaveAccessibleDescription('รหัสผ่านไม่ตรงกับที่ตั้งตอนสมัคร');
  await expect(password).toBeFocused();
  await scan(page, 'verify email: wrong password');

  await confirmEmail(page, user.password); // The wrong try did not use up the link.
  await expect(success).toBeVisible();
  await scan(page, 'verify email: verified');

  const locked = await registerUser(request, 'a11y-verify-locked');
  const link = await mailLink(request, locked.email, 'verify-email');
  for (let i = 1; i <= 5; i++) {
    const res = await request.post('/api/v1/auth/verify-email', {
      headers: { 'X-Forwarded-For': `203.0.113.${i}` },
      data: { token: new URL(link).searchParams.get('token'), password: 'not-the-password' },
    });
    expect(res.status(), await res.text()).toBe(403);
  }
  await page.goto(link);
  await confirmEmail(page, locked.password);
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
  await expect(success).toHaveCount(0);
  await scan(page, 'verify email: locked');

  await page.goto('/auth/verify-email?token=not-a-real-token');
  await confirmEmail(page, locked.password);
  await expect(page.getByRole('heading', { name: 'ยืนยันอีเมลไม่สำเร็จ' })).toBeVisible();
  await scan(page, 'verify email: link refused');
});
