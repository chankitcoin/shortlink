import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/node';
import { DEMO_PASSWORD } from '@/mocks/db';
import { authApi } from '@/lib/api/auth';
import {
  ApiError,
  apiRequest,
  getAccessToken,
  onUnauthorized,
  setAccessToken,
} from '@/lib/api/client';
import { safeNextPath } from '@/lib/safe-next';

describe('api client', () => {
  it('keeps the access token in memory only', async () => {
    await authApi.login({ email: 'demo@example.com', password: DEMO_PASSWORD });
    expect(getAccessToken()).toMatch(/^mock-access\./);
    expect(JSON.stringify({ ...localStorage })).not.toContain('mock-access');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('mock-access');
    expect(document.cookie).not.toContain('mock-access');
  });

  it('sends credentials: include so the refresh cookie travels', async () => {
    // Node's Request drops `credentials`, so check the fetch call itself.
    const spy = vi.spyOn(globalThis, 'fetch');
    await apiRequest('/auth/refresh', { method: 'POST', auth: false }).catch(() => undefined);
    expect(spy.mock.calls[0]?.[1]).toMatchObject({ credentials: 'include', method: 'POST' });
    spy.mockRestore();
  });

  it('refreshes once on 401 for parallel requests, then retries', async () => {
    let refreshCalls = 0;
    server.use(
      http.post('*/api/v1/auth/refresh', () => {
        refreshCalls++;
        return HttpResponse.json({ accessToken: 'mock-access.u_demo' });
      }),
    );
    setAccessToken('expired');
    const users = await Promise.all([authApi.me(), authApi.me(), authApi.me()]);
    expect(users.map((u) => u.email)).toEqual(Array(3).fill('demo@example.com'));
    expect(refreshCalls).toBe(1);
  });

  it('signals logout when refresh fails', async () => {
    const listener = vi.fn();
    const off = onUnauthorized(listener);
    setAccessToken('expired');
    await expect(authApi.me()).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
    off();
  });

  it('maps the error body to ApiError with a Thai message', async () => {
    const error = await authApi
      .login({ email: 'demo@example.com', password: 'wrong-password' })
      .catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('INVALID_CREDENTIALS');
    expect(error.messageTh).toContain('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
  });

  it('reports network failures as NETWORK', async () => {
    server.use(http.post('*/api/v1/auth/login', () => HttpResponse.error()));
    const error = await authApi.login({ email: 'a@b.co', password: 'x' }).catch((e) => e);
    expect(error.code).toBe('NETWORK');
    expect(error.messageTh).toContain('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้');
  });
});

describe('safeNextPath', () => {
  it.each([
    ['/app/links', '/app/links'],
    [null, '/app'],
    ['https://evil.example', '/app'],
    ['//evil.example', '/app'],
    ['/\\evil.example', '/app'],
  ])('%s → %s', (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });
});
