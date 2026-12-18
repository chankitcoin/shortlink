'use client';

import { ThemeProvider } from 'next-themes';
import { AuthProvider } from '@/lib/auth/auth-provider';
import { MockProvider } from '@/mocks/mock-provider';

export function Providers({ children, nonce }: { children: React.ReactNode; nonce?: string }) {
  return (
    <ThemeProvider
      nonce={nonce}
      attribute="class"
      defaultTheme="system"
      enableSystem
      storageKey="shortlink-theme"
      disableTransitionOnChange
    >
      <MockProvider>
        <AuthProvider>{children}</AuthProvider>
      </MockProvider>
    </ThemeProvider>
  );
}
