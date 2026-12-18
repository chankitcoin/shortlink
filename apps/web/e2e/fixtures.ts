import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';

/**
 * Offline stand-in for Cloudflare's Turnstile script, so E2E never depends on the network.
 * Its token names the form's action, so the full-stack API can check it like the real verifier does.
 * It renders a placeholder and "solves" the challenge right away, like the always-pass test sitekey.
 */
const TURNSTILE_STUB = `
window.turnstile = {
  render(el, opts) {
    const box = typeof el === 'string' ? document.querySelector(el) : el;
    box.innerHTML = '<div data-e2e-turnstile-pending style="height:65px;display:flex;align-items:center;gap:8px;padding:0 12px;border:1px solid #888;border-radius:6px">✓ Turnstile (E2E stub)</div>';
    setTimeout(() => {
      opts.callback && opts.callback('e2e-captcha-token.' + opts.action);
      const w = box.querySelector('[data-e2e-turnstile-pending]');
      if (w) { w.removeAttribute('data-e2e-turnstile-pending'); w.setAttribute('data-e2e-turnstile', 'solved'); }
    }, 50);
    return 'e2e-widget';
  },
  reset() {}, remove() {}, execute() {}, isExpired() { return false; },
  getResponse() { return undefined; },
  ready(cb) { cb(); },
};
window.onloadTurnstileCallback && window.onloadTurnstileCallback();
`;

/** Context-level so it also catches requests the MSW service worker passes through. */
export async function stubTurnstile(context: BrowserContext) {
  await context.route('https://challenges.cloudflare.com/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: TURNSTILE_STUB }),
  );
}

export const test = base.extend<{ stubCaptcha: void }>({
  stubCaptcha: [
    async ({ context }, use) => {
      await stubTurnstile(context);
      await use();
    },
    { auto: true },
  ],
});

export { expect };

export const DEMO = { email: 'demo@example.com', password: 'demo-password-123' };
export const UNVERIFIED = { email: 'unverified@example.com', password: 'demo-password-123' };

export async function login(page: Page, user: { email: string; password: string }) {
  await page.getByLabel('อีเมล').fill(user.email);
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
}

/** The page behind a mailed verify link: the sign-up password, then the button. */
export async function confirmEmail(page: Page, password: string) {
  await page.getByLabel('รหัสผ่านที่ตั้งตอนสมัคร').fill(password);
  await page.getByRole('button', { name: 'ยืนยันอีเมล', exact: true }).click();
}

/** Waits until the Turnstile stand-in has handed its token to the form. */
export async function captchaSolved(page: Page) {
  await expect(page.locator('[data-e2e-turnstile="solved"]')).toBeVisible();
}
