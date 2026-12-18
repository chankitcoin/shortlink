import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { ForgotForm } from '@/features/auth/forgot-form';
import { ResetForm } from '@/features/auth/reset-form';
import { VerifyEmailView } from '@/features/auth/verify-email-view';
import { DEMO_PASSWORD, MOCK_TOKENS } from '@/mocks/db';
import { server } from '@/mocks/node';
import { navigation } from './navigation-mock';
import { renderWithProviders } from './render';

describe('ResetForm', () => {
  it('asks for a new link when the token is missing', () => {
    renderWithProviders(<ResetForm />);
    expect(screen.getByRole('alert')).toHaveTextContent('ลิงก์ไม่ครบ');
    expect(screen.getByRole('link', { name: 'ขอลิงก์ใหม่' })).toHaveAttribute(
      'href',
      '/auth/forgot-password',
    );
  });

  it('checks that both passwords match', async () => {
    navigation.setSearch(`token=${MOCK_TOKENS.valid}`);
    renderWithProviders(<ResetForm />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('รหัสผ่านใหม่ (อย่างน้อย 10 ตัว)'), 'Strong-pass-2026');
    await user.type(screen.getByLabelText('ยืนยันรหัสผ่านใหม่'), 'Strong-pass-2027');
    await user.click(screen.getByRole('button', { name: 'บันทึกรหัสผ่านใหม่' }));
    expect(await screen.findByText('รหัสผ่านทั้งสองช่องไม่ตรงกัน')).toBeInTheDocument();
  });

  it('shows TOKEN_EXPIRED with a way to request a new link', async () => {
    navigation.setSearch(`token=${MOCK_TOKENS.expired}`);
    renderWithProviders(<ResetForm />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('รหัสผ่านใหม่ (อย่างน้อย 10 ตัว)'), 'Strong-pass-2026');
    await user.type(screen.getByLabelText('ยืนยันรหัสผ่านใหม่'), 'Strong-pass-2026');
    await user.click(screen.getByRole('button', { name: 'บันทึกรหัสผ่านใหม่' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ลิงก์หมดอายุแล้ว');
    expect(screen.getByRole('link', { name: 'ขอลิงก์ใหม่' })).toBeInTheDocument();
  });

  it('saves and returns to login', async () => {
    navigation.setSearch(`token=${MOCK_TOKENS.valid}`);
    renderWithProviders(<ResetForm />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('รหัสผ่านใหม่ (อย่างน้อย 10 ตัว)'), 'Strong-pass-2026');
    await user.type(screen.getByLabelText('ยืนยันรหัสผ่านใหม่'), 'Strong-pass-2026');
    await user.click(screen.getByRole('button', { name: 'บันทึกรหัสผ่านใหม่' }));
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/login?reset=1'));
  });
});

describe('ForgotForm', () => {
  it('always shows the same answer (no account enumeration)', async () => {
    renderWithProviders(<ForgotForm />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('อีเมล'), 'nobody@example.com');
    await user.click(screen.getByRole('button', { name: /ไม่ใช่บอท/ }));
    await user.click(screen.getByRole('button', { name: 'ส่งลิงก์ตั้งรหัสผ่านใหม่' }));
    expect(await screen.findByRole('status')).toHaveTextContent('ถ้ามีบัญชีที่ใช้อีเมลนี้');
  });
});

describe('VerifyEmailView', () => {
  it('shows the pending email after sign-up', async () => {
    sessionStorage.setItem('shortlink:pending-verify-email', 'new@example.com');
    renderWithProviders(<VerifyEmailView />);
    expect(await screen.findByText('new@example.com')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ส่งอีเมลอีกครั้ง' })).toBeInTheDocument();
  });

  const openLink = (token: string) => {
    navigation.setSearch(`token=${token}`);
    renderWithProviders(<VerifyEmailView />);
  };
  const submit = async (password: string) => {
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('รหัสผ่านที่ตั้งตอนสมัคร'), password);
    await user.click(screen.getByRole('button', { name: 'ยืนยันอีเมล' }));
  };

  it('opening the link alone does not verify; it asks for the sign-up password', async () => {
    let calls = 0;
    server.use(
      http.post('*/api/v1/auth/verify-email', () => {
        calls += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    openLink(MOCK_TOKENS.valid);
    await userEvent.click(await screen.findByRole('button', { name: 'ยืนยันอีเมล' }));
    expect(await screen.findByText('กรุณากรอกรหัสผ่าน')).toBeInTheDocument();
    expect(calls).toBe(0);
    expect(screen.getByRole('link', { name: 'ตั้งรหัสผ่านใหม่' })).toHaveAttribute(
      'href',
      '/auth/forgot-password',
    );
  });

  it('confirms a valid token with the sign-up password', async () => {
    openLink(MOCK_TOKENS.valid);
    await submit(DEMO_PASSWORD);
    expect(await screen.findByText('ยืนยันอีเมลสำเร็จ')).toBeInTheDocument();
  });

  it('a wrong password keeps the form, so the link can be tried again', async () => {
    openLink(MOCK_TOKENS.valid);
    await submit('wrong-password');
    const field = screen.getByLabelText('รหัสผ่านที่ตั้งตอนสมัคร');
    await waitFor(() => expect(field).toHaveAccessibleDescription('รหัสผ่านไม่ตรงกับที่ตั้งตอนสมัคร'));
    await userEvent.clear(field);
    await submit(DEMO_PASSWORD);
    expect(await screen.findByText('ยืนยันอีเมลสำเร็จ')).toBeInTheDocument();
  });

  it('423: says when to try again, without login wording', async () => {
    server.use(
      http.post('*/api/v1/auth/verify-email', () =>
        HttpResponse.json(
          { error: { code: 'ACCOUNT_LOCKED', message: 'x' } },
          { status: 423, headers: { 'Retry-After': '700' } },
        ),
      ),
    );
    openLink(MOCK_TOKENS.valid);
    await submit('wrong-password');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('ยืนยันอีเมลได้อีกครั้งในอีก 12 นาที');
    expect(alert).not.toHaveTextContent('ล็อกอิน');
  });

  it('explains an invalid token and offers resend', async () => {
    openLink('bad');
    await submit(DEMO_PASSWORD);
    expect(await screen.findByRole('alert')).toHaveTextContent('ลิงก์ไม่ถูกต้องหรือถูกใช้ไปแล้ว');
    expect(screen.getByRole('button', { name: 'ส่งอีเมลอีกครั้ง' })).toBeInTheDocument();
  });
});
