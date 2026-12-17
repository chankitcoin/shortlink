/**
 * In-memory fake of the Auth API state, used only by MSW (dev with NEXT_PUBLIC_API_MOCKING=enabled and tests).
 * In the browser it survives reloads through localStorage so register → verify → login works.
 * Passwords here are fake demo values, never real secrets.
 */
import type { User } from '@/lib/api/auth';
import { type MockLink, seedLinks } from './links-db';

interface MockUser extends User {
  password: string;
}

interface MockState {
  users: MockUser[];
  /** userId of the "refresh cookie" holder. Stands in for the httpOnly cookie, which MSW cannot set. */
  session: string | null;
  failedLogins: Record<string, number>;
  links: MockLink[];
}

export const DEMO_PASSWORD = 'demo-password-123';

/** Tokens accepted by the mock for the verify/reset links. */
export const MOCK_TOKENS = { valid: 'valid-token', expired: 'expired-token' } as const;

function seed(): MockState {
  const createdAt = '2026-12-01T03:00:00.000Z';
  return {
    users: [
      {
        id: 'u_demo',
        email: 'demo@example.com',
        name: 'ผู้ใช้ทดลอง',
        role: 'user',
        emailVerified: true,
        createdAt,
        password: DEMO_PASSWORD,
      },
      {
        id: 'u_unverified',
        email: 'unverified@example.com',
        name: 'ยังไม่ยืนยัน',
        role: 'user',
        emailVerified: false,
        createdAt,
        password: DEMO_PASSWORD,
      },
    ],
    session: null,
    failedLogins: {},
    links: seedLinks('u_demo'),
  };
}

const KEY = 'shortlink-mock-db';
let memory: MockState | null = null;

function hasStorage() {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

export function readDb(): MockState {
  if (hasStorage()) {
    const raw = window.localStorage.getItem(KEY);
    if (raw) {
      const state = JSON.parse(raw) as MockState;
      state.links ??= seedLinks('u_demo'); // stored before links existed
      return state;
    }
  }
  memory ??= seed();
  return memory;
}

export function writeDb(state: MockState) {
  memory = state;
  if (hasStorage()) window.localStorage.setItem(KEY, JSON.stringify(state));
}

export function resetDb() {
  memory = null;
  if (hasStorage()) window.localStorage.removeItem(KEY);
  writeDb(seed());
}

export function publicUser(user: MockUser): User {
  const { id, email, name, role, emailVerified, createdAt } = user;
  return { id, email, name, role, emailVerified, createdAt };
}
