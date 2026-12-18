import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { vi } from 'vitest';
import { VerifyBanner } from '@/components/verify-banner';
import { ForgotForm } from '@/features/auth/forgot-form';
import { LoginForm } from '@/features/auth/login-form';
import { RegisterForm } from '@/features/auth/register-form';
import { VerifyEmailView } from '@/features/auth/verify-email-view';
import { useAuth } from '@/lib/auth/auth-provider';
import { server } from '@/mocks/node';
import { renderWithProviders } from './render';

/** SEC-CAP-04: the API refuses a token made for another form, so each form must name its own. */
vi.unmock('@/components/captcha');
vi.mock('@marsidev/react-turnstile', () => ({
  Turnstile: ({ options }: { options: { action?: string } }) => (
    <div data-testid="turnstile">{options.action}</div>
  ),
}));

const action = async () => (await screen.findByTestId('turnstile')).textContent;

describe('Turnstile action', () => {
  it('register', async () => {
    renderWithProviders(<RegisterForm />);
    expect(await action()).toBe('register');
  });

  it('forgot password', async () => {
    renderWithProviders(<ForgotForm />);
    expect(await action()).toBe('forgot-password');
  });

  it('resend from the "check your inbox" page', async () => {
    renderWithProviders(<VerifyEmailView />);
    await userEvent.click(screen.getByRole('button', { name: 'ส่งอีเมลอีกครั้ง' }));
    expect(await action()).toBe('resend-verification');
  });

  it('resend from the banner', async () => {
    function SignedIn() {
      const { setUser } = useAuth();
      const user = {
        id: 'u',
        email: 'a@example.com',
        name: 'a',
        role: 'user' as const,
        emailVerified: false,
        createdAt: '2026-12-01T03:00:00.000Z',
      };
      return <button onClick={() => setUser(user)}>in</button>;
    }
    renderWithProviders(
      <>
        <SignedIn />
        <VerifyBanner />
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'in' }));
    await userEvent.click(screen.getByRole('button', { name: 'ส่งอีเมลยืนยันอีกครั้ง' }));
    expect(await action()).toBe('resend-verification');
  });

  it('login, once the API asks for it', async () => {
    server.use(
      http.post('*/api/v1/auth/login', () =>
        HttpResponse.json({ error: { code: 'CAPTCHA_REQUIRED', message: 'x' } }, { status: 403 }),
      ),
    );
    renderWithProviders(<LoginForm />);
    await userEvent.type(screen.getByLabelText('อีเมล'), 'a@example.com');
    await userEvent.type(screen.getByLabelText('รหัสผ่าน'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'เข้าสู่ระบบ' }));
    expect(await action()).toBe('login');
  });
});
