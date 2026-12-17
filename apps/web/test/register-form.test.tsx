import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { RegisterForm } from '@/features/auth/register-form';
import { server } from '@/mocks/node';
import { navigation } from './navigation-mock';
import { renderWithProviders } from './render';

const fillValid = async () => {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('ชื่อ'), 'มายด์');
  await user.type(screen.getByLabelText('อีเมล'), 'new@example.com');
  await user.type(screen.getByLabelText('รหัสผ่าน (อย่างน้อย 10 ตัว)'), 'Strong-pass-2026');
  return user;
};

describe('RegisterForm', () => {
  it('validates password length and email format in Thai', async () => {
    renderWithProviders(<RegisterForm />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('อีเมล'), 'not-an-email');
    await user.type(screen.getByLabelText('รหัสผ่าน (อย่างน้อย 10 ตัว)'), 'short');
    await user.click(screen.getByRole('button', { name: 'สมัครสมาชิก' }));
    expect(await screen.findByText('รูปแบบอีเมลไม่ถูกต้อง')).toBeInTheDocument();
    expect(screen.getByText('รหัสผ่านต้องมีอย่างน้อย 10 ตัวอักษร')).toBeInTheDocument();
    expect(screen.getByText('กรุณากรอกชื่อ')).toBeInTheDocument();
  });

  it('shows the strength label as text, not colour only', async () => {
    renderWithProviders(<RegisterForm />);
    await fillValid();
    expect(screen.getByText(/ความแข็งแรง: (ดี|แข็งแรง)/)).toBeInTheDocument();
  });

  it('requires the captcha before sending', async () => {
    renderWithProviders(<RegisterForm />);
    const user = await fillValid();
    await user.click(screen.getByRole('button', { name: 'สมัครสมาชิก' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('กรุณายืนยันว่าคุณไม่ใช่บอท');
    expect(navigation.router.push).not.toHaveBeenCalled();
  });

  it('registers and goes to the verify page', async () => {
    renderWithProviders(<RegisterForm />);
    const user = await fillValid();
    await user.click(screen.getByRole('button', { name: /ไม่ใช่บอท/ }));
    await user.click(screen.getByRole('button', { name: 'สมัครสมาชิก' }));
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith('/auth/verify-email'));
    expect(sessionStorage.getItem('shortlink:pending-verify-email')).toBe('new@example.com');
  });

  it('shows CAPTCHA_FAILED from the API in Thai', async () => {
    server.use(
      http.post('*/api/v1/auth/register', () =>
        HttpResponse.json({ error: { code: 'CAPTCHA_FAILED', message: 'x' } }, { status: 403 }),
      ),
    );
    renderWithProviders(<RegisterForm />);
    const user = await fillValid();
    await user.click(screen.getByRole('button', { name: /ไม่ใช่บอท/ }));
    await user.click(screen.getByRole('button', { name: 'สมัครสมาชิก' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ยืนยันว่าไม่ใช่บอทไม่สำเร็จ');
  });
});
