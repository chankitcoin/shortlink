import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LoginForm } from '@/features/auth/login-form';
import { DEMO_PASSWORD } from '@/mocks/db';
import { navigation } from './navigation-mock';
import { renderWithProviders } from './render';

const fill = async (email: string, password: string) => {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('อีเมล'), email);
  await user.type(screen.getByLabelText('รหัสผ่าน'), password);
  await user.click(screen.getByRole('button', { name: 'เข้าสู่ระบบ' }));
};

describe('LoginForm', () => {
  it('shows Thai validation errors and marks fields invalid', async () => {
    renderWithProviders(<LoginForm />);
    await userEvent.click(screen.getByRole('button', { name: 'เข้าสู่ระบบ' }));
    expect(await screen.findByText('กรุณากรอกอีเมล')).toBeInTheDocument();
    expect(screen.getByText('กรุณากรอกรหัสผ่าน')).toBeInTheDocument();
    expect(screen.getByLabelText('อีเมล')).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows INVALID_CREDENTIALS in Thai', async () => {
    renderWithProviders(<LoginForm />);
    await fill('demo@example.com', 'wrong-password');
    expect(await screen.findByRole('alert')).toHaveTextContent('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });

  it('shows ACCOUNT_LOCKED after 5 failures', async () => {
    renderWithProviders(<LoginForm />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('อีเมล'), 'demo@example.com');
    await user.type(screen.getByLabelText('รหัสผ่าน'), 'wrong-password');
    for (let i = 0; i < 6; i++) {
      await user.click(screen.getByRole('button', { name: 'เข้าสู่ระบบ' }));
      await screen.findByRole('alert');
    }
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('บัญชีถูกล็อกชั่วคราว'));
  });

  it('logs in and goes to a safe ?next path', async () => {
    navigation.setSearch('next=/app/links');
    renderWithProviders(<LoginForm />);
    await fill('demo@example.com', DEMO_PASSWORD);
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/app/links'));
  });

  it('ignores an external ?next (open redirect)', async () => {
    navigation.setSearch('next=//evil.example');
    renderWithProviders(<LoginForm />);
    await fill('demo@example.com', DEMO_PASSWORD);
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/app'));
  });
});
