import { captchaSolved, confirmEmail, expect, login, test } from '../e2e/fixtures';
import { mailLink, ownClientIp, PASSWORD, registerUser } from './helpers';

/**
 * SEC-EV-04: mailed links carry a token in the URL, so /auth/* sends `Referrer-Policy: no-referrer`.
 * That policy can also turn the Origin header into "null", which the API's SameOriginGuard refuses,
 * so this walks through every form that runs under it, in the browser, on the real API.
 */
test.use({ extraHTTPHeaders: ownClientIp });

test('SEC-EV-04 no token in any Referer; verify, forgot, reset and login keep their Origin', async ({
  page,
  request,
  baseURL,
}) => {
  const user = await registerUser(request, 'referrer');
  const newPassword = `${PASSWORD}-new`;
  const seen: Promise<{ path: string; method: string; referer?: string; origin?: string }>[] = [];
  page.on('request', (r) => {
    // Headers as sent; a request cut off by a navigation has none.
    const headers = r.allHeaders().catch((): Record<string, string> => ({}));
    seen.push(
      headers.then((h) => ({
        path: new URL(r.url()).pathname,
        method: r.method(),
        referer: h.referer,
        origin: h.origin,
      })),
    );
  });
  const open = async (url: string) => {
    const res = await page.goto(url);
    expect(res!.headers()['referrer-policy'], url).toBe('no-referrer');
  };

  await open(await mailLink(request, user.email, 'verify-email'));
  await confirmEmail(page, user.password);
  await expect(page.getByRole('heading', { name: 'ยืนยันอีเมลสำเร็จ' })).toBeVisible();

  await open('/auth/forgot-password');
  await page.getByLabel('อีเมล').fill(user.email);
  await captchaSolved(page);
  await page.getByRole('button', { name: 'ส่งลิงก์ตั้งรหัสผ่านใหม่' }).click();
  await expect(page.getByText(/ถ้ามีบัญชีที่ใช้อีเมลนี้/)).toBeVisible();

  await open(await mailLink(request, user.email, 'password-reset'));
  await page.getByLabel('รหัสผ่านใหม่ (อย่างน้อย 10 ตัว)').fill(newPassword);
  await page.getByLabel('ยืนยันรหัสผ่านใหม่').fill(newPassword);
  await page.getByRole('button', { name: 'บันทึกรหัสผ่านใหม่' }).click();
  await expect(page).toHaveURL(/\/login\?reset=1$/);

  // No page load in between: login still runs under the no-referrer policy of the reset page.
  await login(page, { email: user.email, password: newPassword });
  await expect(page).toHaveURL(/\/app$/);

  const requests = await Promise.all(seen);
  expect(requests.filter((r) => r.referer?.includes('token='))).toEqual([]);
  for (const name of ['verify-email', 'forgot-password', 'reset-password', 'login']) {
    const post = requests.find((r) => r.method === 'POST' && r.path === `/api/v1/auth/${name}`);
    expect(post?.origin, name).toBe(new URL(baseURL!).origin);
  }
});
