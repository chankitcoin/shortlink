import type { Locator, Page } from '@playwright/test';
import { DEMO, captchaSolved, expect, login, test } from './fixtures';

/**
 * A submit button is disabled while sending, and a disabled button loses the keyboard focus. After a
 * failure the focus must be back on it, every time, so that keyboard users can try again at once.
 */
interface Fault {
  path: string;
  method?: string;
  status?: number;
  code?: string;
  delayMs?: number;
}

/** Slow enough for the disabled button to be painted, which is when the browser drops the focus. */
const setFault = (page: Page, fault: Fault | null) =>
  page.evaluate(
    (value) => localStorage.setItem('msw:faults', value),
    JSON.stringify(fault ? [{ delayMs: 300, ...fault }] : []),
  );

const unavailable = (path: string, method = 'POST'): Fault => ({
  path,
  method,
  status: 503,
  code: 'SERVICE_UNAVAILABLE',
});

/** Two failures in a row with the same message. `beforeRetry` runs once the first one is on screen. */
async function failsTwice(
  page: Page,
  { fault, submit, alert }: { fault: Fault; submit: Locator; alert: Locator },
  beforeRetry?: () => Promise<void>,
) {
  await setFault(page, fault);
  let calls = 0;
  page.on('request', (r) => {
    if (
      r.method() === fault.method &&
      new RegExp(fault.path).test(r.url().split('/api/v1')[1] ?? '')
    )
      calls += 1;
  });
  await submit.focus();
  for (const attempt of [1, 2]) {
    await page.keyboard.press('Enter');
    await expect(submit).toBeDisabled();
    await expect(submit).toBeEnabled();
    await expect(alert).toBeVisible();
    expect(calls).toBe(attempt);
    await expect(submit, `focus after failure ${attempt}`).toBeFocused({ timeout: 2_000 });
    if (attempt === 1) await beforeRetry?.();
  }
}

const formAlert = (page: Page) => page.getByTestId('form-error');
/** The name changes while sending, so the button is found by its place in the form. */
const submitOf = (scope: Page | Locator) => scope.locator('button[type="submit"]');

test.describe('auth forms: focus after a failed submit', () => {
  test('login', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('อีเมล').fill(DEMO.email);
    await page.getByLabel('รหัสผ่าน', { exact: true }).fill(DEMO.password);
    await failsTwice(page, {
      fault: unavailable('^/auth/login$'),
      submit: submitOf(page),
      alert: formAlert(page),
    });
  });

  test('register', async ({ page }) => {
    await page.goto('/register');
    await page.getByLabel('ชื่อ', { exact: true }).fill('ทดสอบ');
    await page.getByLabel('อีเมล').fill('new@example.com');
    await page.getByLabel(/^รหัสผ่าน/).fill('long-password-123');
    await captchaSolved(page);
    await failsTwice(
      page,
      {
        fault: unavailable('^/auth/register$'),
        submit: submitOf(page),
        alert: formAlert(page),
      },
      () => captchaSolved(page),
    );
  });

  test('forgot password', async ({ page }) => {
    await page.goto('/auth/forgot-password');
    await page.getByLabel('อีเมล').fill(DEMO.email);
    await captchaSolved(page);
    await failsTwice(
      page,
      {
        fault: unavailable('^/auth/forgot-password$'),
        submit: submitOf(page),
        alert: formAlert(page),
      },
      () => captchaSolved(page),
    );
  });

  test('reset password', async ({ page }) => {
    await page.goto('/auth/reset-password?token=valid-token');
    await page.getByLabel(/^รหัสผ่านใหม่/).fill('long-password-123');
    await page.getByLabel('ยืนยันรหัสผ่านใหม่').fill('long-password-123');
    await failsTwice(page, {
      fault: unavailable('^/auth/reset-password$'),
      submit: submitOf(page),
      alert: formAlert(page),
    });
  });

  test('confirm email', async ({ page }) => {
    await page.goto('/auth/verify-email?token=valid-token');
    await page.getByLabel('รหัสผ่านที่ตั้งตอนสมัคร').fill('long-password-123');
    await failsTwice(page, {
      fault: unavailable('^/auth/verify-email$'),
      submit: submitOf(page),
      alert: formAlert(page),
    });
  });

  test('confirm email: a wrong password goes to the field, not the button', async ({ page }) => {
    await page.goto('/auth/verify-email?token=valid-token');
    const password = page.getByLabel('รหัสผ่านที่ตั้งตอนสมัคร');
    await password.fill('wrong-password-1');
    for (let i = 0; i < 2; i++) {
      await submitOf(page).press('Enter');
      await expect(submitOf(page)).toBeDisabled();
      await expect(submitOf(page)).toBeEnabled();
      await expect(password).toBeFocused();
      await expect(password).toHaveAccessibleDescription(/รหัสผ่านไม่ตรง/);
    }
  });

  test('confirm email: a refused link goes to the next step', async ({ page }) => {
    await page.goto('/auth/verify-email?token=expired-token');
    await page.getByLabel('รหัสผ่านที่ตั้งตอนสมัคร').fill('long-password-123');
    await submitOf(page).press('Enter');
    await expect(page.getByRole('heading', { name: 'ยืนยันอีเมลไม่สำเร็จ' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'ส่งอีเมลอีกครั้ง' })).toBeFocused();
  });

  test('focus stays in the field when Enter was pressed there', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('อีเมล').fill(DEMO.email);
    const password = page.getByLabel('รหัสผ่าน', { exact: true });
    await password.fill('wrong-password');
    await password.press('Enter');
    await expect(formAlert(page)).toBeVisible();
    await expect(submitOf(page)).toBeEnabled();
    await expect(password).toBeFocused();
  });
});

test.describe('links: focus after a failed request', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login?next=%2Fapp%2Flinks');
    await login(page, DEMO);
    await expect(page.getByTestId('link-row').first()).toBeVisible();
  });

  const openDetail = async (page: Page) => {
    await page.getByRole('main').getByRole('link', { name: 'promo', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'promo' })).toBeVisible();
  };

  test('create dialog, then a field error goes to the field', async ({ page }) => {
    await page.getByRole('button', { name: 'สร้างลิงก์ใหม่' }).click();
    const dialog = page.getByTestId('create-link-dialog');
    const url = dialog.getByLabel('ลิงก์ปลายทาง');
    await url.fill('https://example.com/focus');
    await failsTwice(page, {
      fault: unavailable('^/links$'),
      submit: submitOf(dialog),
      alert: formAlert(page),
    });

    await setFault(page, null);
    await url.fill('https://unsafe.example.com/');
    await submitOf(dialog).press('Enter');
    await expect(url).toHaveAttribute('aria-invalid', 'true');
    await expect(submitOf(dialog)).toBeEnabled();
    await expect(url).toBeFocused();
  });

  test('edit dialog', async ({ page }) => {
    await openDetail(page);
    await page.getByRole('button', { name: 'แก้ไข', exact: true }).click();
    const dialog = page.getByTestId('edit-link-dialog');
    await dialog.getByLabel('ชื่อเรียก').fill('ชื่อใหม่');
    await failsTwice(page, {
      fault: unavailable('^/links/[^/]+$', 'PATCH'),
      submit: submitOf(dialog),
      alert: formAlert(page),
    });
  });

  test('delete dialog: Tab while sending stays in the dialog', async ({ page }) => {
    await openDetail(page);
    await page.getByRole('button', { name: 'ลบ', exact: true }).click();
    const dialog = page.getByTestId('delete-link-dialog');
    const submit = dialog.getByRole('button', { name: /^(ลบลิงก์|กำลังลบ…)$/ });
    await failsTwice(page, {
      fault: unavailable('^/links/[^/]+$', 'DELETE'),
      submit,
      alert: formAlert(page),
    });

    await page.keyboard.press('Enter');
    await expect(submit).toBeDisabled();
    await page.keyboard.press('Tab');
    await expect(dialog.locator(':focus')).toHaveCount(1);
    await expect(submit).toBeEnabled();
    await expect(dialog.locator(':focus')).toHaveCount(1);
    await expect(submit).not.toBeFocused(); // the user moved on: do not pull the focus back
  });

  test('turn a link off', async ({ page }) => {
    await openDetail(page);
    await failsTwice(page, {
      fault: unavailable('^/links/[^/]+$', 'PATCH'),
      submit: page.getByRole('button', { name: 'ปิดใช้งาน' }),
      alert: page.getByRole('main').getByRole('alert'),
    });
  });

  for (const format of ['PNG', 'SVG']) {
    test(`QR dialog: ${format} download`, async ({ page }) => {
      const row = page.getByTestId('link-row').first();
      await row.getByRole('button', { name: /^QR Code ของ/ }).click();
      const dialog = page.getByTestId('qr-dialog');
      const submit = dialog.getByRole('button', { name: `ดาวน์โหลด QR Code แบบ ${format}` });
      await expect(submit).toBeVisible();
      await failsTwice(page, {
        fault: unavailable('^/links/[^/]+/qr', 'GET'),
        submit,
        alert: dialog.getByRole('alert'),
      });
    });
  }
});

/** Only slow, so the disabled or loading state is painted; the normal mock then answers. */
const slow = { path: '^/links/', delayMs: 300 };

test.describe('links: focus after a request that worked', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login?next=%2Fapp%2Flinks');
    await login(page, DEMO);
    await page.getByRole('main').getByRole('link', { name: 'promo', exact: true }).click();
    await expect(page.getByRole('button', { name: /แบบ PNG$/ })).toBeVisible();
    await setFault(page, slow);
  });

  test('turn a link off and on again', async ({ page }) => {
    const toggle = page.getByRole('button', { name: /^(ปิด|เปิด)ใช้งาน$/ });
    await toggle.focus();
    for (const next of ['เปิดใช้งาน', 'ปิดใช้งาน']) {
      await page.keyboard.press('Enter');
      await expect(toggle).toBeDisabled();
      await expect(toggle).toBeEnabled();
      await expect(toggle).toHaveText(next);
      await expect(toggle).toBeFocused();
    }
  });

  test('QR downloads, also twice in a row', async ({ page }) => {
    for (const format of ['PNG', 'PNG', 'SVG']) {
      const button = page.getByRole('button', { name: `ดาวน์โหลด QR Code แบบ ${format}` });
      const download = page.waitForEvent('download');
      await button.press('Enter');
      await expect(button).toBeDisabled();
      await download;
      await expect(button).toBeEnabled();
      await expect(button).toBeFocused();
    }
  });

  test('the focus is not pulled back when the user moved on', async ({ page }) => {
    const toggle = page.getByRole('button', { name: /^(ปิด|เปิด)ใช้งาน$/ });
    const edit = page.getByRole('button', { name: 'แก้ไข', exact: true });
    await toggle.press('Enter');
    await expect(toggle).toBeDisabled();
    await edit.focus();
    await expect(toggle).toBeEnabled();
    await expect(edit).toBeFocused();

    const png = page.getByRole('button', { name: /แบบ PNG$/ });
    await png.press('Enter');
    await expect(png).toBeDisabled();
    await edit.focus();
    await expect(png).toBeEnabled();
    await expect(edit).toBeFocused();
  });
});

test.describe('QR preview: focus after "ลองใหม่"', () => {
  const openPreview = {
    page: async (page: Page) => {
      await page.getByRole('main').getByRole('link', { name: 'promo', exact: true }).click();
      return page.getByRole('main');
    },
    dialog: async (page: Page) => {
      const row = page.getByTestId('link-row').first();
      await row.getByRole('button', { name: /^QR Code ของ/ }).click();
      return page.getByTestId('qr-dialog');
    },
  };

  for (const place of ['page', 'dialog'] as const) {
    test(`${place}: fails again, then works`, async ({ page }) => {
      await page.goto('/login?next=%2Fapp%2Flinks');
      await login(page, DEMO);
      await expect(page.getByTestId('link-row').first()).toBeVisible();
      await setFault(page, unavailable('/qr$', 'GET'));
      const scope = await openPreview[place](page);
      const retry = scope.getByTestId('qr-error').getByRole('button', { name: 'ลองใหม่' });
      const loading = scope.getByText('กำลังโหลด QR Code');
      await expect(retry).toBeVisible();
      // The first failure comes from opening the page, not from a button: leave the focus alone.
      await expect(retry).not.toBeFocused();

      await retry.focus();
      for (let i = 0; i < 2; i++) {
        await page.keyboard.press('Enter');
        await expect(loading).toBeAttached();
        await expect(retry).toBeFocused();
      }

      await setFault(page, slow);
      await page.keyboard.press('Enter');
      await expect(loading).toBeAttached();
      await expect(scope.getByRole('img', { name: /^QR Code ของลิงก์/ })).toBeVisible();
      await expect(scope.getByRole('button', { name: /แบบ PNG$/ })).toBeFocused();
    });
  }

  test('the focus is not pulled back when the user moved on', async ({ page }) => {
    await page.goto('/login?next=%2Fapp%2Flinks');
    await login(page, DEMO);
    await expect(page.getByTestId('link-row').first()).toBeVisible();
    await setFault(page, unavailable('/qr$', 'GET'));
    const main = await openPreview.page(page);
    await main.getByTestId('qr-error').getByRole('button', { name: 'ลองใหม่' }).press('Enter');
    await expect(main.getByText('กำลังโหลด QR Code')).toBeAttached();
    const edit = main.getByRole('button', { name: 'แก้ไข', exact: true });
    await edit.focus();
    await expect(main.getByTestId('qr-error')).toBeVisible();
    await expect(edit).toBeFocused();
  });
});

/**
 * "ลองใหม่" disappears while loading. If it fails again the focus must be back on it; if it works
 * the focus goes to the heading of what was loaded. It must never end up on <body>.
 */
test.describe('page loads: focus after "ลองใหม่"', () => {
  const places = [
    {
      name: 'dashboard',
      path: '/app',
      fault: '^/stats/overview$',
      error: 'dashboard-error',
      heading: 'ภาพรวมสถิติ',
      loaded: (main: Locator) => main.getByTestId('summary-cards'),
    },
    {
      name: 'links list',
      path: '/app/links',
      fault: '^/links$',
      error: 'links-error',
      heading: 'ลิงก์ของฉัน',
      loaded: (main: Locator) => main.getByTestId('link-row').first(),
    },
    {
      name: 'link stats',
      path: 'promo',
      fault: '^/links/[^/]+/stats$',
      error: 'stats-error',
      heading: 'สถิติ',
      loaded: (main: Locator) => main.getByRole('img', { name: /กราฟแท่งคลิกรายวัน/ }),
    },
    {
      name: 'link page',
      path: 'promo',
      fault: '^/links/[^/]+$',
      error: 'link-error',
      heading: 'promo',
      loaded: (main: Locator) => main.getByTestId('short-url'),
    },
  ];
  type Place = (typeof places)[number];

  /** Opens the page with the load failing, and waits for the error. */
  const openFailing = async (page: Page, place: Place) => {
    await page.goto('/login?next=%2Fapp%2Flinks');
    await login(page, DEMO);
    const main = page.getByRole('main');
    await expect(main.getByTestId('link-row').first()).toBeVisible();
    let path = place.path;
    if (path === 'promo') {
      const link = main.getByRole('link', { name: 'promo', exact: true });
      path = (await link.getAttribute('href'))!;
    }
    await setFault(page, unavailable(place.fault, 'GET'));
    await page.goto(path);
    const error = main.getByTestId(place.error);
    const retry = error.getByRole('button', { name: 'ลองใหม่' });
    await expect(retry).toBeVisible();
    return { main, error, retry };
  };

  for (const place of places) {
    test(`${place.name}: fails again, then works`, async ({ page }) => {
      const { main, error, retry } = await openFailing(page, place);
      // The first failure comes from opening the page, not from a button: leave the focus alone.
      await expect(page.locator('body')).toBeFocused();

      await retry.focus();
      for (const attempt of [1, 2]) {
        await page.keyboard.press('Enter');
        await expect(error).toBeHidden();
        await expect(error).toBeVisible();
        await expect(retry, `focus after failure ${attempt}`).toBeFocused({ timeout: 2_000 });
      }

      await setFault(page, { path: place.fault });
      await page.keyboard.press('Enter');
      await expect(error).toBeHidden();
      await expect(place.loaded(main)).toBeVisible();
      await expect(main.getByRole('heading', { name: place.heading, exact: true })).toBeFocused({
        timeout: 2_000,
      });
    });

    test(`${place.name}: the focus is not pulled back when the user moved on`, async ({ page }) => {
      const { main, error, retry } = await openFailing(page, place);
      const elsewhere = page.getByRole('banner').getByRole('link').first();
      await retry.press('Enter');
      await expect(error).toBeHidden();
      await elsewhere.focus();
      await expect(error).toBeVisible();
      await expect(elsewhere).toBeFocused();

      await setFault(page, { path: place.fault });
      await retry.press('Enter');
      await expect(error).toBeHidden();
      await elsewhere.focus();
      await expect(place.loaded(main)).toBeVisible();
      await expect(elsewhere).toBeFocused();
    });
  }
});

test('delete account dialog: focus after a failed request', async ({ page }) => {
  await page.goto('/login?next=%2Fapp%2Fsettings');
  await login(page, DEMO);
  await page.getByLabel('ยืนยันด้วยรหัสผ่าน').fill(DEMO.password);
  await page.getByRole('button', { name: 'ลบบัญชีของฉัน' }).click();
  const dialog = page.getByTestId('delete-account-dialog');
  await dialog.getByLabel('พิมพ์คำว่า "ลบ" เพื่อยืนยัน').fill('ลบ');
  await failsTwice(page, {
    fault: unavailable('^/me/delete$'),
    submit: submitOf(dialog),
    alert: formAlert(page),
  });
});
