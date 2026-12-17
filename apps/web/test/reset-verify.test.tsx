import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ForgotForm } from '@/features/auth/forgot-form';
import { ResetForm } from '@/features/auth/reset-form';
import { VerifyEmailView } from '@/features/auth/verify-email-view';
import { MOCK_TOKENS } from '@/mocks/db';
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

  it('confirms a valid token', async () => {
    navigation.setSearch(`token=${MOCK_TOKENS.valid}`);
    renderWithProviders(<VerifyEmailView />);
    expect(await screen.findByText('ยืนยันอีเมลสำเร็จ')).toBeInTheDocument();
  });

  it('explains an invalid token and offers resend', async () => {
    navigation.setSearch('token=bad');
    renderWithProviders(<VerifyEmailView />);
    expect(await screen.findByRole('alert')).toHaveTextContent('ลิงก์ไม่ถูกต้องหรือถูกใช้ไปแล้ว');
    expect(screen.getByRole('button', { name: 'ส่งอีเมลอีกครั้ง' })).toBeInTheDocument();
  });
});
