import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { server } from '@/mocks/node';
import { resetDb } from '@/mocks/db';
import { setAccessToken } from '@/lib/api/client';
import { navigation } from './navigation-mock';

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  usePathname: () => navigation.pathname,
  useSearchParams: () => navigation.searchParams,
  useParams: () => navigation.params,
}));

// Turnstile needs Cloudflare's script; tests use a button that "solves" it.
vi.mock('@/components/captcha', async () => {
  const React = await import('react');
  return {
    Captcha: ({ onToken }: { onToken: (t: string | null) => void }) =>
      React.createElement(
        'button',
        { type: 'button', onClick: () => onToken('test-captcha-token') },
        'ยืนยันว่าไม่ใช่บอท (ทดสอบ)',
      ),
  };
});

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// Recharts' ResponsiveContainer and object URLs for QR images.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
URL.createObjectURL ??= () => 'blob:mock';
URL.revokeObjectURL ??= () => undefined;

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  resetDb();
  sessionStorage.clear();
  setAccessToken(null);
  navigation.reset();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());
