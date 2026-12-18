import { apiRequest, setAccessToken } from './client';

/** `User` from docs/openapi.yaml */
export interface User {
  id: string;
  email: string;
  name: string;
  role: 'user' | 'admin';
  emailVerified: boolean;
  createdAt: string;
}

const pub = { auth: false } as const;

export const authApi = {
  register: (input: { email: string; password: string; name: string; captchaToken: string }) =>
    apiRequest<{ user: User }>('/auth/register', { ...pub, method: 'POST', body: input }),

  /** `password` is the one chosen at sign-up. A wrong one is 403 and does not use up the link. */
  verifyEmail: (input: { token: string; password: string }) =>
    apiRequest<void>('/auth/verify-email', { ...pub, method: 'POST', body: input }),

  resendVerification: (input: { email: string; captchaToken: string }) =>
    apiRequest<void>('/auth/resend-verification', { ...pub, method: 'POST', body: input }),

  /** `captchaToken` is needed only after 403 CAPTCHA_REQUIRED (too many failed logins). */
  async login(input: { email: string; password: string; captchaToken?: string }) {
    const res = await apiRequest<{ accessToken: string; user: User }>('/auth/login', {
      ...pub,
      method: 'POST',
      body: input,
    });
    setAccessToken(res.accessToken);
    return res.user;
  },

  async logout() {
    try {
      await apiRequest<void>('/auth/logout', { ...pub, method: 'POST' });
    } finally {
      setAccessToken(null);
    }
  },

  forgotPassword: (input: { email: string; captchaToken: string }) =>
    apiRequest<void>('/auth/forgot-password', { ...pub, method: 'POST', body: input }),

  resetPassword: (input: { token: string; newPassword: string }) =>
    apiRequest<void>('/auth/reset-password', { ...pub, method: 'POST', body: input }),

  /** Permanent. A wrong password is 403 INVALID_CREDENTIALS, so it never looks like an expired session. */
  async deleteAccount(password: string) {
    await apiRequest<void>('/me/delete', { method: 'POST', body: { password } });
    setAccessToken(null);
  },

  me: () => apiRequest<{ user: User }>('/me').then((r) => r.user),
};
