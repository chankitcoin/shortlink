import { http, HttpResponse, delay } from 'msw';
import type { ErrorCode } from '@shortlink/shared';
import { MOCK_TOKENS, publicUser, readDb, writeDb } from './db';
import { linkHandlers } from './links-handlers';

const api = (path: string) => `*/api/v1${path}`;

const fail = (status: number, code: ErrorCode, message = code) =>
  HttpResponse.json({ error: { code, message } }, { status });

const bearerUserId = (request: Request) =>
  request.headers.get('Authorization')?.match(/^Bearer mock-access\.(.+)$/)?.[1] ?? null;

const issueAccess = (userId: string) => `mock-access.${userId}`;

type Body = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

const tokenCheck = (token: string) => {
  if (token === MOCK_TOKENS.valid) return null;
  if (token === MOCK_TOKENS.expired) return fail(400, 'TOKEN_EXPIRED');
  return fail(400, 'TOKEN_INVALID');
};

/** Mirrors docs/openapi.yaml (auth + me). Behaviour notes follow ARCHITECTURE §4 and §9. */
export const handlers = [
  http.post(api('/auth/register'), async ({ request }) => {
    await delay(150);
    const body = (await request.json()) as Body;
    const email = str(body.email).toLowerCase();
    const password = str(body.password);
    const name = str(body.name).trim();
    if (!str(body.captchaToken)) return fail(403, 'CAPTCHA_FAILED');
    if (!email.includes('@') || password.length < 10 || !name) return fail(400, 'VALIDATION_ERROR');
    const db = readDb();
    let user = db.users.find((u) => u.email === email);
    if (!user) {
      user = {
        id: `u_${Date.now().toString(36)}`,
        email,
        name,
        role: 'user',
        emailVerified: false,
        createdAt: new Date().toISOString(),
        password,
      };
      db.users.push(user);
      writeDb(db);
    }
    // Duplicate email: same 201 body (no account enumeration, §9.1).
    return HttpResponse.json(
      { user: { ...publicUser(user), name, emailVerified: false } },
      { status: 201 },
    );
  }),

  http.post(api('/auth/verify-email'), async ({ request }) => {
    await delay(150);
    const body = (await request.json()) as Body;
    const error = tokenCheck(str(body.token));
    if (error) return error;
    const db = readDb();
    // The mock's one token stands for every mailed link, so the password picks the account.
    const pending = db.users.find((u) => !u.emailVerified && u.password === str(body.password));
    if (!pending) return fail(403, 'INVALID_CREDENTIALS');
    pending.emailVerified = true;
    writeDb(db);
    return new HttpResponse(null, { status: 204 });
  }),

  http.post(api('/auth/resend-verification'), async ({ request }) => {
    await delay(150);
    const body = (await request.json()) as Body;
    if (!str(body.captchaToken)) return fail(403, 'CAPTCHA_FAILED');
    return new HttpResponse(null, { status: 204 });
  }),

  http.post(api('/auth/login'), async ({ request }) => {
    await delay(150);
    const body = (await request.json()) as Body;
    const email = str(body.email).toLowerCase();
    const db = readDb();
    if ((db.failedLogins[email] ?? 0) >= 5) return fail(423, 'ACCOUNT_LOCKED');
    const user = db.users.find((u) => u.email === email);
    if (!user || user.password !== str(body.password)) {
      db.failedLogins[email] = (db.failedLogins[email] ?? 0) + 1;
      writeDb(db);
      return fail(401, 'INVALID_CREDENTIALS');
    }
    db.failedLogins[email] = 0;
    db.session = user.id;
    writeDb(db);
    return HttpResponse.json({ accessToken: issueAccess(user.id), user: publicUser(user) });
  }),

  http.post(api('/auth/refresh'), async () => {
    const db = readDb();
    if (!db.session) return fail(401, 'UNAUTHORIZED');
    return HttpResponse.json({ accessToken: issueAccess(db.session) });
  }),

  http.post(api('/auth/logout'), () => {
    const db = readDb();
    db.session = null;
    writeDb(db);
    return new HttpResponse(null, { status: 204 });
  }),

  http.post(api('/auth/forgot-password'), async ({ request }) => {
    await delay(150);
    const body = (await request.json()) as Body;
    if (!str(body.captchaToken)) return fail(403, 'CAPTCHA_FAILED');
    return new HttpResponse(null, { status: 204 });
  }),

  http.post(api('/auth/reset-password'), async ({ request }) => {
    await delay(150);
    const body = (await request.json()) as Body;
    const error = tokenCheck(str(body.token));
    if (error) return error;
    if (str(body.newPassword).length < 10) return fail(400, 'VALIDATION_ERROR');
    const db = readDb();
    db.session = null; // reset revokes every refresh token
    writeDb(db);
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(api('/me'), ({ request }) => {
    const userId = bearerUserId(request);
    const user = readDb().users.find((u) => u.id === userId);
    if (!user) return fail(401, 'UNAUTHORIZED');
    return HttpResponse.json({ user: publicUser(user) });
  }),

  http.post(api('/me/delete'), async ({ request }) => {
    await delay(150);
    const userId = bearerUserId(request);
    const db = readDb();
    const user = db.users.find((u) => u.id === userId);
    if (!user) return fail(401, 'UNAUTHORIZED');
    const password = str(((await request.json()) as Body).password);
    if (!password || password.length > 128) return fail(400, 'VALIDATION_ERROR');
    if (password !== user.password) return fail(403, 'INVALID_CREDENTIALS');
    db.users = db.users.filter((u) => u.id !== userId);
    db.links = db.links.filter((l) => l.userId !== userId);
    db.session = null;
    writeDb(db);
    return new HttpResponse(null, { status: 204 });
  }),
  ...linkHandlers,
];
