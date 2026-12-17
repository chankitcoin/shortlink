import { expect, type APIRequestContext } from '@playwright/test';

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
    data: { ...user, name: `E2E ${tag}`, captchaToken: 'e2e-captcha-token' },
  });
  expect(res.status(), await res.text()).toBe(201);
  return user;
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
