import { render } from '@testing-library/react';
import { ThemeProvider } from 'next-themes';
import { AuthProvider } from '@/lib/auth/auth-provider';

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
