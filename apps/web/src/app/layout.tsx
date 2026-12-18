import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Sans_Thai } from 'next/font/google';
import { headers } from 'next/headers';
import { Providers } from './providers';
import './globals.css';

const plexThai = IBM_Plex_Sans_Thai({
  subsets: ['thai', 'latin'],
  weight: ['400', '500', '600'],
  display: 'swap',
  variable: '--font-plex-thai',
});

export const metadata: Metadata = {
  title: { default: 'Shortlink', template: '%s · Shortlink' },
  description: 'ย่อลิงก์ ติดตามคลิก และสร้าง QR Code',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f5f8fc' },
    { media: '(prefers-color-scheme: dark)', color: '#0f1729' },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Set by middleware.ts. Reading it also makes every page render per request, which a nonce
  // needs: a prerendered page would carry no nonce and its scripts would be blocked.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    // next-themes sets the class before paint; suppressHydrationWarning covers that attribute only.
    <html lang="th" className={plexThai.variable} suppressHydrationWarning>
      <body className="min-h-dvh">
        <Providers nonce={nonce}>{children}</Providers>
      </body>
    </html>
  );
}
