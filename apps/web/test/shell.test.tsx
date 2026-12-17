import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BottomNav } from '@/components/bottom-nav';
import { RequireAuth } from '@/components/require-auth';
import { ThemeToggle } from '@/components/theme-toggle';
import { VerifyBanner } from '@/components/verify-banner';
import { useAuth } from '@/lib/auth/auth-provider';
import { DEMO_PASSWORD } from '@/mocks/db';
import { navigation } from './navigation-mock';
import { renderWithProviders } from './render';

describe('ThemeToggle', () => {
  it('has an aria-label and switches + remembers the theme', async () => {
    renderWithProviders(<ThemeToggle />);
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: /เปลี่ยนธีม \(ตอนนี้: ตามระบบ\)/ });
    await user.click(button);
    await user.click(await screen.findByRole('menuitemradio', { name: 'มืด' }));
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'));
    expect(localStorage.getItem('shortlink-theme')).toBe('dark');
    expect(screen.getByRole('button', { name: /ตอนนี้: มืด/ })).toBeInTheDocument();
  });
});

describe('BottomNav', () => {
  it('has the 3 tabs and marks the current page', () => {
    navigation.pathname = '/app/links';
    renderWithProviders(<BottomNav />);
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['ลิงก์', 'สถิติ', 'ตั้งค่า']);
    expect(screen.getByRole('link', { name: 'ลิงก์' })).toHaveAttribute('aria-current', 'page');
  });
});

function LoginAs({ email }: { email: string }) {
  const { login } = useAuth();
  return (
    <button type="button" onClick={() => void login(email, DEMO_PASSWORD)}>
      login
    </button>
  );
}

describe('VerifyBanner', () => {
  it('shows only for unverified users', async () => {
    renderWithProviders(
      <>
        <LoginAs email="unverified@example.com" />
        <VerifyBanner />
      </>,
    );
    expect(screen.queryByTestId('verify-banner')).not.toBeInTheDocument();
    await act(() => userEvent.click(screen.getByText('login')));
    expect(await screen.findByTestId('verify-banner')).toHaveTextContent('ยังไม่ได้ยืนยันอีเมล');
    await userEvent.click(screen.getByRole('button', { name: 'ส่งอีเมลยืนยันอีกครั้ง' }));
    await userEvent.click(screen.getByRole('button', { name: /ไม่ใช่บอท/ }));
    expect(await screen.findByText('ส่งแล้ว ตรวจกล่องอีเมลของคุณ')).toBeInTheDocument();
  });
});

describe('RequireAuth', () => {
  it('redirects to login with ?next when there is no session', async () => {
    navigation.pathname = '/app/links';
    renderWithProviders(
      <RequireAuth>
        <p>secret</p>
      </RequireAuth>,
    );
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenCalledWith('/login?next=%2Fapp%2Flinks'),
    );
    expect(screen.queryByText('secret')).not.toBeInTheDocument();
  });
});
