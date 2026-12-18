'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { authApi, type User } from '@/lib/api/auth';
import { PENDING_EMAIL_KEY } from '@/lib/auth/pending-email';
import { getAccessToken, onUnauthorized, refreshAccessToken } from '@/lib/api/client';

/**
 * 'signed-out' = the user pressed log out (no ?next= redirect), 'anonymous' = no/expired session,
 * 'deleted' = the user just deleted the account (goes to the landing page, which confirms it).
 */
type Status = 'idle' | 'loading' | 'authenticated' | 'anonymous' | 'signed-out' | 'deleted';

interface AuthContextValue {
  status: Status;
  user: User | null;
  /** Restore the session from the refresh cookie (once). Resolves to the user or null. */
  ensureSession: () => Promise<User | null>;
  login: (email: string, password: string, captchaToken?: string) => Promise<User>;
  logout: () => Promise<void>;
  /** Rejects (session kept) when the password is wrong or the API fails. */
  deleteAccount: (password: string) => Promise<void>;
  setUser: (user: User | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

let sessionPromise: Promise<User | null> | null = null;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [status, setStatus] = useState<Status>('idle');

  const setUser = useCallback((next: User | null) => {
    setUserState(next);
    setStatus(next ? 'authenticated' : 'anonymous');
  }, []);

  useEffect(() => {
    const unsubscribe = onUnauthorized(() => setUser(null));
    return () => {
      unsubscribe();
    };
  }, [setUser]);

  const ensureSession = useCallback(async () => {
    if (user && getAccessToken()) return user;
    setStatus((s) => (s === 'authenticated' ? s : 'loading'));
    sessionPromise ??= (async () => {
      try {
        if (!getAccessToken() && !(await refreshAccessToken())) return null;
        return await authApi.me();
      } catch {
        return null;
      } finally {
        sessionPromise = null;
      }
    })();
    const restored = await sessionPromise;
    setUser(restored);
    return restored;
  }, [user, setUser]);

  const login = useCallback(
    async (email: string, password: string, captchaToken?: string) => {
      const loggedIn = await authApi.login({ email, password, captchaToken });
      setUser(loggedIn);
      return loggedIn;
    },
    [setUser],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setUserState(null);
      setStatus('signed-out');
    }
  }, [setUser]);

  const deleteAccount = useCallback(async (password: string) => {
    await authApi.deleteAccount(password);
    sessionStorage.removeItem(PENDING_EMAIL_KEY); // holds the email typed at sign-up
    setUserState(null);
    setStatus('deleted');
  }, []);

  const value = useMemo(
    () => ({ status, user, ensureSession, login, logout, deleteAccount, setUser }),
    [status, user, ensureSession, login, logout, deleteAccount, setUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
