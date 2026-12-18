import { captchaSolved, confirmEmail, expect, login, test } from '../e2e/fixtures';
import {
  createLinkInUi,
  mailLink,
  newAlias,
  ownClientIp,
  registerUser,
  signIn,
  verifiedUser,
  visibleLinks,
} from './helpers';

/** E2E-02, E2E-03, E2E-07, E2E-08, E2E-09 (test plan §4.3) on the real web + real API. */

const DEST = 'http://dest.e2e.test/landing';

test.use({ extraHTTPHeaders: ownClientIp });

test('E2E-02 unverified user: banner, resend, no links until verified', async ({
  page,
  request,
}) => {
  const user = await registerUser(request, 'unverified');
  const firstMail = await mailLink(request, user.email, 'verify-email');

  await test.step('login works and the banner shows', async () => {
    await signIn(page, user);
    await expect(page.getByTestId('verify-banner')).toBeVisible();
  });

  await test.step('links cannot be created: the UI says why and the API refuses', async () => {
    await page.goto('/app/links');
    await expect(page.getByRole('button', { name: 'สร้างลิงก์ใหม่' })).toBeDisabled();
    await expect(page.getByText('ยืนยันอีเมลก่อนจึงจะสร้างลิงก์ได้')).toBeVisible();
    const session = await request.post('/api/v1/auth/login', { data: user });
    const { accessToken } = (await session.json()) as { accessToken: string };
    const res = await request.post('/api/v1/links', {
      headers: { Authorization: `Bearer ${accessToken}` },
      data: { originalUrl: DEST },
    });
    expect(res.status()).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'EMAIL_NOT_VERIFIED',
    );
  });

  let newMail = '';
  await test.step('resend delivers a new mail with a new token', async () => {
    const banner = page.getByTestId('verify-banner');
    await banner.getByRole('button', { name: 'ส่งอีเมลยืนยันอีกครั้ง' }).click();
    await expect(banner).toContainText('ส่งแล้ว ตรวจกล่องอีเมลของคุณ');
    await expect
      .poll(async () => (newMail = await mailLink(request, user.email, 'verify-email')))
      .not.toBe(firstMail);
  });

  await test.step('after verifying, the banner is gone and a link can be created', async () => {
    await page.goto(newMail);
    await confirmEmail(page, user.password);
    await expect(page.getByRole('heading', { name: 'ยืนยันอีเมลสำเร็จ' })).toBeVisible();
    const alias = newAlias('verified');
    const dialog = await createLinkInUi(page, { url: DEST, alias });
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('links-notice')).toContainText('แล้ว');
    await expect(page.getByTestId('verify-banner')).toHaveCount(0);
  });
});

test('E2E-03 forgot → reset → new password; the old sessions are signed out', async ({
  browser,
  context,
  page,
  request,
  extraHTTPHeaders,
}) => {
  const user = await registerUser(request, 'reset');
  const newPassword = 'E2e-changed-pass-2026';

  // The old session, on another device.
  const otherDevice = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    extraHTTPHeaders,
    ignoreHTTPSErrors: test.info().project.use.ignoreHTTPSErrors,
  });
  const oldTab = await otherDevice.newPage();
  await signIn(oldTab, user);
  // And one in another tab of this browser.
  const sameBrowserTab = await context.newPage();
  await signIn(sameBrowserTab, user);

  await test.step('forgot password sends a mail', async () => {
    await page.goto('/auth/forgot-password');
    await page.getByLabel('อีเมล').fill(user.email);
    await captchaSolved(page);
    await page.getByRole('button', { name: 'ส่งลิงก์ตั้งรหัสผ่านใหม่' }).click();
    await expect(page.getByText(/ถ้ามีบัญชีที่ใช้อีเมลนี้/)).toBeVisible();
  });

  const link = await mailLink(request, user.email, 'password-reset');
  const reset = async () => {
    await page.goto(link);
    await page.getByLabel('รหัสผ่านใหม่ (อย่างน้อย 10 ตัว)').fill(newPassword);
    await page.getByLabel('ยืนยันรหัสผ่านใหม่').fill(newPassword);
    await page.getByRole('button', { name: 'บันทึกรหัสผ่านใหม่' }).click();
  };
  await test.step('set a new password', async () => {
    await reset();
    await expect(page).toHaveURL(/\/login\?reset=1$/);
    await expect(page.getByText(/ตั้งรหัสผ่านใหม่แล้ว/)).toBeVisible();
  });

  await test.step('old sessions are signed out on the next refresh', async () => {
    await oldTab.reload();
    await expect(oldTab).toHaveURL(/\/login/);
    await sameBrowserTab.reload();
    await expect(sameBrowserTab).toHaveURL(/\/login/);
  });

  await test.step('the reset link works only once', async () => {
    await reset();
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(page).not.toHaveURL(/\/login/);
  });

  await test.step('the old password fails, the new one works', async () => {
    await page.goto('/login');
    await login(page, user);
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
    await signIn(page, { email: user.email, password: newPassword });
  });
  await otherDevice.close();
});

test('E2E-07 an access token the API rejects is refreshed without signing the user out', async ({
  page,
  request,
}) => {
  const user = await verifiedUser(request, 'expired');
  await signIn(page, user);

  // The real token lives 15 min. Spoil it once on the way out: the real API answers 401, like expiry.
  let spoiled = 0;
  await page.route('**/api/v1/links?**', async (route) => {
    if (spoiled++ > 0) return route.continue();
    await route.continue({
      headers: { ...route.request().headers(), authorization: 'Bearer expired.token.value' },
    });
  });
  const statuses: number[] = [];
  let refreshes = 0;
  page.on('response', (r) => {
    if (r.url().includes('/api/v1/links?')) statuses.push(r.status());
    if (r.url().endsWith('/api/v1/auth/refresh')) refreshes += 1;
  });

  // In-app navigation keeps the page (and its token) alive; a reload would refresh anyway.
  await page.getByRole('link', { name: 'ลิงก์', exact: true }).first().click();
  await expect(page.getByTestId('links-empty')).toBeVisible();
  await expect(page).toHaveURL(/\/app\/links$/);
  expect(statuses.slice(0, 2)).toEqual([401, 200]);
  expect(refreshes).toBe(1);
});

test('E2E-08 after logout, Back does not show the old data', async ({ page, request }) => {
  const user = await verifiedUser(request, 'back');
  await signIn(page, user);
  const alias = newAlias('back');
  const dialog = await createLinkInUi(page, { url: DEST, alias });
  await expect(dialog).toBeHidden();
  await expect(visibleLinks(page)).toHaveCount(1);

  await page.getByRole('button', { name: 'บัญชีของฉัน' }).click();
  await page.getByRole('menuitem', { name: 'ออกจากระบบ' }).click();
  await expect(page).not.toHaveURL(/\/app/);

  await page.goBack();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByTestId(/^link-(row|card)$/)).toHaveCount(0);
  await expect(page.getByText(alias.toLowerCase())).toHaveCount(0);
});

test('E2E-09 delete the account: signed out, login fails, old links are 404', async ({
  page,
  request,
}) => {
  const user = await verifiedUser(request, 'delete');
  await signIn(page, user);
  const alias = newAlias('delete');
  const dialog = await createLinkInUi(page, { url: DEST, alias });
  await expect(dialog).toBeHidden();
  const visit = () => request.get(`/${alias.toLowerCase()}`, { maxRedirects: 0 });
  // Also puts the link in the redirect cache, which deletion must clear.
  expect((await visit()).status()).toBe(302);

  const confirmDelete = async (password: string) => {
    await page.getByLabel('ยืนยันด้วยรหัสผ่าน').fill(password);
    await page.getByRole('button', { name: 'ลบบัญชีของฉัน' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'ลบบัญชีถาวร?' });
    await confirm.getByLabel('พิมพ์คำว่า "ลบ" เพื่อยืนยัน').fill('ลบ');
    await confirm.getByRole('button', { name: 'ลบบัญชีถาวร' }).click();
  };

  await test.step('a wrong password deletes nothing', async () => {
    await page.goto('/app/settings');
    await confirmDelete('not-the-password');
    await expect(page.getByLabel('ยืนยันด้วยรหัสผ่าน')).toHaveAccessibleDescription(
      'รหัสผ่านไม่ถูกต้อง บัญชียังไม่ถูกลบ',
    );
    expect((await visit()).status()).toBe(302);
  });

  await test.step('the right password deletes the account and signs out', async () => {
    await confirmDelete(user.password);
    await expect(page.getByTestId('account-deleted')).toContainText('ลบบัญชีแล้ว');
    await page.goto('/app');
    await expect(page).toHaveURL(/\/login/);
  });

  await test.step('the old link is 404, also from the cache', async () => {
    expect((await visit()).status()).toBe(404);
  });

  await test.step('login fails like an unknown account', async () => {
    await login(page, user);
    await expect(page.getByRole('main').getByRole('alert')).toContainText('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
    await expect(page).toHaveURL(/\/login/);
  });
});

test('SEC-BF-05 one account guessed from many IPs: the owner solves a captcha and gets in', async ({
  page,
  request,
}) => {
  const user = await verifiedUser(request, 'guessed');
  for (let i = 1; i <= 10; i++) {
    const res = await request.post('/api/v1/auth/login', {
      headers: { 'X-Forwarded-For': `203.0.113.${i}` },
      data: { email: user.email, password: 'a-wrong-guess' },
    });
    expect(res.status(), await res.text()).toBe(401);
  }

  await page.goto('/login');
  await login(page, user);
  await expect(page.getByRole('main').getByRole('alert')).toContainText('กรุณายืนยันว่าไม่ใช่บอท');
  await captchaSolved(page);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
  await expect(page).toHaveURL(/\/app$/);
});
