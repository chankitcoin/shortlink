import { render } from '@testing-library/react';
import { ThemeProvider } from 'next-themes';
import { useEffect } from 'react';
import { AuthProvider, useAuth } from '@/lib/auth/auth-provider';
import { DEMO_PASSWORD } from '@/mocks/db';

export function renderWithProviders(ui: React.ReactElement) {
  return render(
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      storageKey="shortlink-theme"
    >
      <AuthProvider>{ui}</AuthProvider>
    </ThemeProvider>,
  );
}

/** Signs in through the mock API first, then renders `ui` (like pages behind RequireAuth). */
export function renderSignedIn(ui: React.ReactElement, email = 'demo@example.com') {
  return renderWithProviders(<SignedIn email={email}>{ui}</SignedIn>);
}

function SignedIn({ email, children }: { email: string; children: React.ReactNode }) {
  const { login, user } = useAuth();
  useEffect(() => {
    void login(email, DEMO_PASSWORD);
  }, [email, login]);
  return user ? children : null;
}
