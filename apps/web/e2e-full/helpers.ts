import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { login } from '../e2e/fixtures';

export const PASSWORD = 'E2e-strong-pass-2026';

/** A new address per run, so reruns never clash. example.com never receives mail. */
export function newEmail(tag: string): string {
  return `e2e-${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

/** The newest mail link from the E2E server's in-memory mailbox (never a real inbox). */
export async function mailLink(
  request: APIRequestContext,
  to: string,
  kind: 'verify-email' | 'password-reset',
): Promise<string> {
  const url = `${process.env.E2E_MAIL_URL}/mail/last?to=${encodeURIComponent(to)}&kind=${kind}`;
  let link = '';
  await expect
    .poll(async () => {
      const res = await request.get(url);
      if (!res.ok()) return '';
      link = ((await res.json()) as { link: string }).link;
      return link;
    })
    .not.toBe('');
  return link;
}

/**
 * An access token from a separate API login (own request context, own refresh cookie), for
 * lookups and checks behind the UI. It never calls /auth/refresh with the browser's cookie: two refreshes
 * with the same token count as reuse, and the API then rightly revokes the browser's session.
 */
export async function apiToken(
  request: APIRequestContext,
  user: { email: string; password: string },
): Promise<string> {
  const res = await request.post('/api/v1/auth/login', {
    data: user,
  });
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { accessToken: string }).accessToken;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** A new account made through the API (captcha token accepted by the E2E server), unverified. */
export async function registerUser(
  request: APIRequestContext,
  tag: string,
): Promise<{ email: string; password: string }> {
  const user = { email: newEmail(tag), password: PASSWORD };
  const res = await request.post('/api/v1/auth/register', {
    data: { ...user, name: `E2E ${tag}`, captchaToken: 'e2e-captcha-token.register' },
  });
  expect(res.status(), await res.text()).toBe(201);
  return user;
}

/** Registers through the API and opens the mailed link's token through the API too. */
export async function verifiedUser(request: APIRequestContext, tag: string) {
  const user = await registerUser(request, tag);
  const link = await mailLink(request, user.email, 'verify-email');
  const res = await request.post('/api/v1/auth/verify-email', {
    data: { token: new URL(link).searchParams.get('token'), password: user.password },
  });
  expect(res.status(), await res.text()).toBe(204);
  return user;
}

export async function signIn(page: Page, user: { email: string; password: string }) {
  await page.goto('/login');
  await login(page, user);
  await expect(page).toHaveURL(/\/app$/);
}

/** Creates a link through the dialog on /app/links. */
export async function createLinkInUi(page: Page, link: { url: string; alias: string }) {
  await page.goto('/app/links');
  await page.getByRole('button', { name: 'สร้างลิงก์ใหม่' }).click();
  const dialog = page.getByRole('dialog', { name: 'สร้างลิงก์ใหม่' });
  await dialog.getByLabel('ลิงก์ปลายทาง').fill(link.url);
  await dialog.getByLabel('ชื่อลิงก์สั้น (ไม่บังคับ)').fill(link.alias);
  await dialog.getByRole('button', { name: 'สร้างลิงก์' }).click();
  return dialog;
}

/** A mixed-case alias that no other test or run uses. */
export const newAlias = (tag: string) =>
  `E2E-${tag}-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** Test-only switches of the E2E server (never part of the app). */
export async function safeBrowsing(
  request: APIRequestContext,
  state: 'up' | 'down' | 'unsafe',
): Promise<void> {
  const res = await request.post(`${process.env.E2E_MAIL_URL}/safe-browsing?state=${state}`);
  expect(res.status()).toBe(204);
}

/**
 * Auth endpoints allow 10 requests/min per client IP (AUTH_RATE_LIMIT) and every test comes from
 * 127.0.0.1. The E2E server trusts loopback as a proxy, so each test gets its own client IP from
 * the benchmark range 198.18.0.0/15 (never routed). Use with test.use({ extraHTTPHeaders }).
 */
export const ownClientIp = async (
  // Playwright requires a destructuring pattern as a fixture's first argument.
  // eslint-disable-next-line no-empty-pattern
  {}: object,
  use: (headers: Record<string, string>) => Promise<void>,
) => {
  const n = Math.floor(Math.random() * 2 ** 17);
  await use({ 'X-Forwarded-For': `198.${18 + (n >> 16)}.${(n >> 8) & 255}.${n & 255}` });
};
