import { DEMO, UNVERIFIED, captchaSolved, confirmEmail, expect, login, test } from './fixtures';

test.describe('register', () => {
  test('signs up and lands on "check your inbox"', async ({ page }) => {
    await page.goto('/register');
    await expect(page.getByRole('heading', { name: 'สร้างบัญชี' })).toBeVisible();
    await page.getByLabel('ชื่อ').fill('ผู้ทดสอบ E2E');
    await page.getByLabel('อีเมล').fill('e2e@example.com');
    await page.getByLabel('รหัสผ่าน (อย่างน้อย 10 ตัว)').fill('Strong-pass-2026!');
    await expect(page.getByText(/ความแข็งแรง:/)).toBeVisible();
    await captchaSolved(page);
    await page.getByRole('button', { name: 'สมัครสมาชิก' }).click();
    await expect(page).toHaveURL(/\/auth\/verify-email$/);
    await expect(page.getByRole('heading', { name: 'ตรวจอีเมลของคุณ' })).toBeVisible();
    await expect(page.getByText('e2e@example.com')).toBeVisible();
  });

  test('shows Thai validation errors', async ({ page }) => {
    await page.goto('/register');
    await page.getByLabel('อีเมล').fill('not-an-email');
    await page.getByRole('button', { name: 'สมัครสมาชิก' }).click();
    await expect(page.getByText('รูปแบบอีเมลไม่ถูกต้อง')).toBeVisible();
    await expect(page.getByText('รหัสผ่านต้องมีอย่างน้อย 10 ตัวอักษร')).toBeVisible();
  });

  test('verifies the email from the link', async ({ page }) => {
    await page.goto('/auth/verify-email?token=valid-token');
    await confirmEmail(page, UNVERIFIED.password);
    await expect(page.getByRole('heading', { name: 'ยืนยันอีเมลสำเร็จ' })).toBeVisible();
  });
});

test.describe('login', () => {
  test('wrong password shows the Thai error', async ({ page }) => {
    await page.goto('/login');
    await login(page, { email: DEMO.email, password: 'wrong-password' });
    await expect(page.getByRole('main').getByRole('alert')).toContainText('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
  });

  test('protected page → login → back to the page, session survives reload', async ({ page }) => {
    await page.goto('/app/links');
    await expect(page).toHaveURL(/\/login\?next=%2Fapp%2Flinks/);
    await login(page, DEMO);
    await expect(page).toHaveURL(/\/app\/links$/);
    await expect(page.getByRole('heading', { name: 'ลิงก์ของฉัน' })).toBeVisible();
    await expect(page.getByTestId('verify-banner')).toHaveCount(0);

    await page.reload(); // access token is memory-only; refresh restores it
    await expect(page.getByRole('heading', { name: 'ลิงก์ของฉัน' })).toBeVisible();

    const stored = await page.evaluate(
      () => JSON.stringify({ ...localStorage, ...sessionStorage }) + document.cookie,
    );
    expect(stored).not.toContain('mock-access'); // SEC-RT-05: no access token in storage

    await page.getByRole('button', { name: 'บัญชีของฉัน' }).click();
    await page.getByRole('menuitem', { name: 'ออกจากระบบ' }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('unverified user sees the verify banner', async ({ page }) => {
    await page.goto('/login');
    await login(page, UNVERIFIED);
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId('verify-banner')).toContainText('ยังไม่ได้ยืนยันอีเมล');
  });
});

test.describe('password reset', () => {
  test('forgot password always shows the same answer', async ({ page }) => {
    await page.goto('/auth/forgot-password');
    await page.getByLabel('อีเมล').fill('nobody@example.com');
    await captchaSolved(page);
    await page.getByRole('button', { name: 'ส่งลิงก์ตั้งรหัสผ่านใหม่' }).click();
    await expect(page.getByRole('main').getByRole('status')).toContainText('ถ้ามีบัญชีที่ใช้อีเมลนี้');
  });

  test('sets a new password from the link', async ({ page }) => {
    await page.goto('/auth/reset-password?token=valid-token');
    await page.getByLabel('รหัสผ่านใหม่ (อย่างน้อย 10 ตัว)').fill('Brand-new-pass-1');
    await page.getByLabel('ยืนยันรหัสผ่านใหม่').fill('Brand-new-pass-1');
    await page.getByRole('button', { name: 'บันทึกรหัสผ่านใหม่' }).click();
    await expect(page).toHaveURL(/\/login\?reset=1$/);
    await expect(page.getByRole('main').getByRole('status')).toContainText('ตั้งรหัสผ่านใหม่แล้ว');
  });
});
