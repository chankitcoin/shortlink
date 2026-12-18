import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

// deploy/selfhost/env/web.env.example has `NEXT_PUBLIC_API_BASE=`: the value is then '' and not undefined.
it.each([
  ['', '/api/v1'],
  [undefined, '/api/v1'],
  ['https://api.example/api/v1/', 'https://api.example/api/v1'],
])('NEXT_PUBLIC_API_BASE=%j -> %s', async (value, expected) => {
  vi.stubEnv('NEXT_PUBLIC_API_BASE', value);
  vi.resetModules();
  expect((await import('@/lib/env')).API_BASE).toBe(expected);
});
