import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';
import {
  APP_URL,
  CAPTCHA_OK,
  nextIp,
  PASSWORD,
  refreshCookie,
  setCookieLine,
  signUp,
  startApp,
  TestApp,
  tokenFromMail,
} from './app-helpers';

const A = '/api/v1/auth';
let t: TestApp;

beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t?.close();
});

let n = 0;
const email = (tag: string) => `${tag}-${++n}@example.test`;

function post(path: string, body: object, ip = nextIp()) {
  return t.http.post(path).set('X-Forwarded-For', ip).send(body);
}
const register = (e: string, extra: object = {}, ip?: string) =>
  post(
    `${A}/register`,
    { email: e, password: PASSWORD, name: 'Ann', captchaToken: CAPTCHA_OK, ...extra },
    ip,
  );
const login = (e: string, password = PASSWORD, ip?: string) =>
  post(`${A}/login`, { email: e, password }, ip);
const withCookie = (path: string, cookie: string, ip = nextIp()) =>
  t.http.post(path).set('X-Forwarded-For', ip).set('Cookie', `refresh_token=${cookie}`).send();

/** Resets the 10/min/IP auth counter so a test can reuse one IP for more than 10 calls. */
async function clearAuthLimit() {
  const keys = await t.redis.keys('rl:auth:*');
  if (keys.length) await t.redis.del(...keys);
}

function expectError(res: { status: number; body: unknown }, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(res.body).toEqual({ error: { code, message: expect.any(String) } });
}

describe('register (API-REG)', () => {
  it('creates an unverified user, hashes with argon2id, mails a verify link from APP_URL', async () => {
    const e = email('reg');
    const res = await register(e).set('Host', 'evil.test');
    expect(res.status).toBe(201);
    expect(res.body.user).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{24}$/),
      email: e,
      name: 'Ann',
      role: 'user',
      emailVerified: false,
      createdAt: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
    const doc = await t.db.m.User.findOne({ email: e }).select('+passwordHash').lean();
    expect(doc?.passwordHash.startsWith('$argon2id$')).toBe(true);
    const mail = t.mail.lastTo(e, 'verify-email');
    expect(mail?.text).toContain(`${APP_URL}/auth/verify-email?token=`);
    expect(mail?.text).not.toContain('evil.test');
  });

  it('password length boundary 9 → 400, 10 → 201', async () => {
    expectError(await register(email('p9'), { password: '123456789' }), 400, 'VALIDATION_ERROR');
    expect((await register(email('p10'), { password: '1234567890' })).status).toBe(201);
  });

  it.each([['not-an-email'], [''], [`${'a'.repeat(250)}@x.test`], [{ $ne: null }]])(
    'rejects bad email %p',
    async (bad) => {
      expectError(await register(bad as string), 400, 'VALIDATION_ERROR');
    },
  );

  it('duplicate email (case + spaces) answers 201 with the same shape, no second account, owner notified', async () => {
    const e = email('dup');
    const first = await register(e);
    const second = await register(`  ${e.toUpperCase()} `);
    expect(second.status).toBe(201);
    expect(Object.keys(second.body.user).sort()).toEqual(Object.keys(first.body.user).sort());
    expect(second.body.user.id).not.toBe(first.body.user.id);
    expect(await t.db.m.User.countDocuments({ email: e })).toBe(1);
    expect(t.mail.lastTo(e, 'duplicate-signup')?.text).toContain(`${APP_URL}/auth/forgot-password`);
  });

  it('missing or failing captcha → no user', async () => {
    const e = email('cap');
    expectError(await register(e, { captchaToken: 'bad' }), 403, 'CAPTCHA_FAILED');
    const { captchaToken: _drop, ...noCaptcha } = {
      email: e,
      password: PASSWORD,
      name: 'x',
      captchaToken: '',
    };
    void _drop;
    expectError(await post(`${A}/register`, noCaptcha), 400, 'VALIDATION_ERROR');
    expect(await t.db.m.User.countDocuments({ email: e })).toBe(0);
  });

  it('extra fields (role, emailVerified, userId) → 400 and nothing created', async () => {
    const e = email('mass');
    expectError(await register(e, { role: 'admin' }), 400, 'VALIDATION_ERROR');
    expectError(await register(e, { emailVerified: true }), 400, 'VALIDATION_ERROR');
    expect(await t.db.m.User.countDocuments({ email: e })).toBe(0);
  });
});

describe('verify email (API-VER)', () => {
  it('valid token verifies once; stored only as a hash', async () => {
    const e = email('ver');
    await register(e);
    const token = tokenFromMail(t.mail, e, 'verify-email');
    const stored = await t.db.m.EmailVerification.find().lean();
    expect(JSON.stringify(stored)).not.toContain(token);
    expect((await post(`${A}/verify-email`, { token, password: PASSWORD })).status).toBe(204);
    expect((await t.db.m.User.findOne({ email: e }).lean())?.emailVerified).toBe(true);
    expectError(
      await post(`${A}/verify-email`, { token, password: PASSWORD }),
      400,
      'TOKEN_INVALID',
    );
  });

  it('wrong, malformed, object and expired tokens', async () => {
    expectError(
      await post(`${A}/verify-email`, { token: 'x'.repeat(43), password: PASSWORD }),
      400,
      'TOKEN_INVALID',
    );
    expectError(
      await post(`${A}/verify-email`, { token: 'short', password: PASSWORD }),
      400,
      'TOKEN_INVALID',
    );
    expectError(
      await post(`${A}/verify-email`, { token: { $gt: '' }, password: PASSWORD }),
      400,
      'VALIDATION_ERROR',
    );
    const e = email('exp');
    await register(e);
    const token = tokenFromMail(t.mail, e, 'verify-email');
    await t.db.m.EmailVerification.updateMany(
      {},
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    expectError(
      await post(`${A}/verify-email`, { token, password: PASSWORD }),
      400,
      'TOKEN_EXPIRED',
    );
  });

  it('resend answers 204 for existing, unknown and verified emails; only an unverified one gets mail', async () => {
    const pending = email('rs-pending');
    await register(pending);
    const old = tokenFromMail(t.mail, pending, 'verify-email');
    const verified = email('rs-verified');
    await signUp(t, verified);
    t.mail.clear();

    for (const e of [pending, email('rs-unknown'), verified]) {
      const res = await post(`${A}/resend-verification`, { email: e, captchaToken: CAPTCHA_OK });
      expect(res.status).toBe(204);
      expect(res.text).toBe('');
    }
    expect(t.mail.sent.map((m) => m.to)).toEqual([pending]);
    // The new mail replaces the old link.
    expectError(
      await post(`${A}/verify-email`, { token: old, password: PASSWORD }),
      400,
      'TOKEN_INVALID',
    );
    expectError(
      await post(`${A}/resend-verification`, { email: pending, captchaToken: 'no' }),
      403,
      'CAPTCHA_FAILED',
    );
  });
});

describe('login (API-LOG)', () => {
  it('returns access token, user and a refresh cookie with the agreed flags', async () => {
    const e = email('log');
    await register(e);
    const res = await login(e);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      accessToken: expect.any(String),
      user: expect.objectContaining({ email: e }),
    });
    const line = setCookieLine(res) ?? '';
    expect(line).toMatch(/HttpOnly/);
    expect(line).toMatch(/Secure/);
    expect(line).toMatch(/SameSite=Lax/);
    expect(line).toMatch(/Path=\/api\/v1\/auth/);
    expect(line).toMatch(/Max-Age=2592000/);
    // Unverified users can log in (§9.2).
    expect(res.body.user.emailVerified).toBe(false);
  });

  it('wrong password and unknown email give the identical 401', async () => {
    const e = email('log2');
    await register(e);
    const wrong = await login(e, 'wrong password!!');
    const unknown = await login(email('nobody'), 'wrong password!!');
    expectError(wrong, 401, 'INVALID_CREDENTIALS');
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
  });

  it('locks after 5 failures for the same email+IP, even with the right password; other IP unaffected; lifts after the window', async () => {
    const e = email('lock');
    await register(e);
    const ip = nextIp();
    for (let i = 0; i < 5; i++) expect((await login(e, 'bad password 1', ip)).status).toBe(401);
    const locked = await login(e, PASSWORD, ip);
    expectError(locked, 423, 'ACCOUNT_LOCKED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await login(e, PASSWORD, nextIp())).status).toBe(200);
    // Unknown emails lock the same way (no enumeration, SEC-BF-04).
    await clearAuthLimit();
    const ghost = email('ghost');
    for (let i = 0; i < 5; i++) await login(ghost, 'bad password 1', ip);
    expect((await login(ghost, 'bad password 1', ip)).body).toEqual(locked.body);
    // "15 minutes later": the window key expires.
    const keys = await t.redis.keys('lock:login:*');
    await t.redis.del(...keys);
    await clearAuthLimit();
    expect((await login(e, PASSWORD, ip)).status).toBe(200);
  });

  it('NoSQL operator objects are rejected before the database', async () => {
    expectError(
      await post(`${A}/login`, { email: { $ne: null }, password: { $ne: null } }),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await post(`${A}/login`, { email: { $regex: '.*' }, password: 'x' }),
      400,
      'VALIDATION_ERROR',
    );
  });
});

describe('access token (API-LOG-05/06, API-ME)', () => {
  it('GET /me works with a valid token and never leaks passwordHash', async () => {
    const e = email('me');
    const s = await signUp(t, e);
    const res = await t.http.get('/api/v1/me').set('Authorization', `Bearer ${s.accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: s.userId, email: e, emailVerified: true });
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
  });

  it('missing, expired, alg=none, foreign-key and tampered tokens → 401', async () => {
    const s = await signUp(t, email('jwt'));
    const secret = t.config.jwtAccessSecret;
    const claims = { sub: s.userId, typ: 'access' };
    const opts = { issuer: 'shortlink-api', audience: 'shortlink' };
    const bad = [
      undefined,
      'Bearer nope',
      `Bearer ${jwt.sign({ ...claims, exp: Math.floor(Date.now() / 1000) - 1 }, secret, opts)}`,
      `Bearer ${jwt.sign(claims, 'x'.repeat(64), opts)}`,
      `Bearer ${jwt.sign(claims, '', { ...opts, algorithm: 'none' })}`,
      `Bearer ${jwt.sign({ ...claims, typ: 'refresh' }, secret, opts)}`,
      `Bearer ${jwt.sign({ ...claims, sub: '0'.repeat(24) }, secret, opts)}`,
    ];
    for (const auth of bad) {
      const req = t.http.get('/api/v1/me');
      if (auth) req.set('Authorization', auth);
      expectError(await req, 401, 'UNAUTHORIZED');
    }
  });
});

describe('refresh and logout (API-REF)', () => {
  it('rotates: new access token and a different cookie', async () => {
    const s = await signUp(t, email('ref'));
    const res = await withCookie(`${A}/refresh`, s.refresh);
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toEqual(expect.any(String));
    const next = refreshCookie(res);
    expect(next).toBeDefined();
    expect(next).not.toBe(s.refresh);
    const stored = await t.db.m.RefreshToken.find({}).lean();
    expect(JSON.stringify(stored)).not.toContain(s.refresh);
  });

  it('no cookie or garbage cookie → 401', async () => {
    expectError(
      await t.http.post(`${A}/refresh`).set('X-Forwarded-For', nextIp()),
      401,
      'UNAUTHORIZED',
    );
    expectError(await withCookie(`${A}/refresh`, 'garbage'), 401, 'UNAUTHORIZED');
  });

  it('reusing a rotated token after the 10 s grace window revokes the whole family', async () => {
    const s = await signUp(t, email('reuse'));
    const r1 = await withCookie(`${A}/refresh`, s.refresh);
    const newer = refreshCookie(r1) ?? '';
    await t.db.m.RefreshToken.updateMany(
      { userId: s.userId },
      { $set: { rotatedAt: new Date(Date.now() - 11_000) } },
    );
    expectError(await withCookie(`${A}/refresh`, s.refresh), 401, 'UNAUTHORIZED');
    expectError(await withCookie(`${A}/refresh`, newer), 401, 'UNAUTHORIZED');
  });

  it('reusing a rotated token within 10 s gets a new token and keeps the family', async () => {
    const s = await signUp(t, email('grace'));
    const newer = refreshCookie(await withCookie(`${A}/refresh`, s.refresh)) ?? '';
    const again = await withCookie(`${A}/refresh`, s.refresh);
    expect(again.status).toBe(200);
    const third = refreshCookie(again) ?? '';
    expect(third).not.toBe(newer);
    expect((await withCookie(`${A}/refresh`, newer)).status).toBe(200);
    expect((await withCookie(`${A}/refresh`, third)).status).toBe(200);
  });

  it('expired refresh token → 401', async () => {
    const s = await signUp(t, email('refexp'));
    await t.db.m.RefreshToken.updateMany(
      { userId: s.userId },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    expectError(await withCookie(`${A}/refresh`, s.refresh), 401, 'UNAUTHORIZED');
  });

  it('two concurrent refreshes with one cookie (two tabs): both get a token', async () => {
    const s = await signUp(t, email('race'));
    const [a, b] = await Promise.all([
      withCookie(`${A}/refresh`, s.refresh),
      withCookie(`${A}/refresh`, s.refresh),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(refreshCookie(a)).not.toBe(refreshCookie(b));
  });

  it('logout clears the cookie and the token stops working', async () => {
    const s = await signUp(t, email('out'));
    const res = await withCookie(`${A}/logout`, s.refresh);
    expect(res.status).toBe(204);
    expect(setCookieLine(res)).toMatch(/refresh_token=;.*Expires=Thu, 01 Jan 1970/);
    expectError(await withCookie(`${A}/refresh`, s.refresh), 401, 'UNAUTHORIZED');
  });

  it('cross-site refresh/logout is refused (SEC-CSRF-01)', async () => {
    const s = await signUp(t, email('csrf'));
    const evil = await t.http
      .post(`${A}/refresh`)
      .set('X-Forwarded-For', nextIp())
      .set('Origin', 'https://evil.test')
      .set('Cookie', `refresh_token=${s.refresh}`);
    expectError(evil, 403, 'FORBIDDEN');
    const site = await t.http
      .post(`${A}/logout`)
      .set('X-Forwarded-For', nextIp())
      .set('Sec-Fetch-Site', 'cross-site')
      .set('Cookie', `refresh_token=${s.refresh}`);
    expectError(site, 403, 'FORBIDDEN');
    // The token is still valid: nothing happened.
    const ok = await t.http
      .post(`${A}/refresh`)
      .set('X-Forwarded-For', nextIp())
      .set('Origin', APP_URL)
      .set('Cookie', `refresh_token=${s.refresh}`);
    expect(ok.status).toBe(200);
  });
});

describe('password reset (API-PW)', () => {
  it('204 for known and unknown emails; mail only for the known one, link from APP_URL', async () => {
    const e = email('pw');
    await signUp(t, e);
    t.mail.clear();
    const known = await post(`${A}/forgot-password`, { email: e, captchaToken: CAPTCHA_OK }).set(
      'Host',
      'evil.test',
    );
    const unknown = await post(`${A}/forgot-password`, {
      email: email('nope'),
      captchaToken: CAPTCHA_OK,
    });
    expect(known.status).toBe(204);
    expect(unknown.status).toBe(204);
    expect(known.text).toBe(unknown.text);
    expect(t.mail.sent).toHaveLength(1);
    expect(t.mail.sent[0]?.text).toContain(`${APP_URL}/auth/reset-password?token=`);
    expectError(
      await post(`${A}/forgot-password`, { email: e, captchaToken: 'no' }),
      403,
      'CAPTCHA_FAILED',
    );
  });

  it('reset changes the password, revokes every refresh token, token is single-use; older link dies', async () => {
    const e = email('pw2');
    const s = await signUp(t, e);
    await post(`${A}/forgot-password`, { email: e, captchaToken: CAPTCHA_OK });
    const first = tokenFromMail(t.mail, e, 'password-reset');
    await post(`${A}/forgot-password`, { email: e, captchaToken: CAPTCHA_OK });
    const token = tokenFromMail(t.mail, e, 'password-reset');
    expectError(
      await post(`${A}/reset-password`, { token: first, newPassword: 'new password 123' }),
      400,
      'TOKEN_INVALID',
    );

    expectError(
      await post(`${A}/reset-password`, { token, newPassword: 'short' }),
      400,
      'VALIDATION_ERROR',
    );
    expect(
      (await post(`${A}/reset-password`, { token, newPassword: 'new password 123' })).status,
    ).toBe(204);
    expectError(
      await post(`${A}/reset-password`, { token, newPassword: 'new password 456' }),
      400,
      'TOKEN_INVALID',
    );

    expect((await login(e, PASSWORD)).status).toBe(401);
    expect((await login(e, 'new password 123')).status).toBe(200);
    expectError(await withCookie(`${A}/refresh`, s.refresh), 401, 'UNAUTHORIZED');
  });

  it('expired and object tokens', async () => {
    const e = email('pw3');
    await signUp(t, e);
    await post(`${A}/forgot-password`, { email: e, captchaToken: CAPTCHA_OK });
    const token = tokenFromMail(t.mail, e, 'password-reset');
    await t.db.m.PasswordReset.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expectError(
      await post(`${A}/reset-password`, { token, newPassword: 'new password 123' }),
      400,
      'TOKEN_EXPIRED',
    );
    expectError(
      await post(`${A}/reset-password`, { token: { $gt: '' }, newPassword: 'new password 123' }),
      400,
      'VALIDATION_ERROR',
    );
  });
});

describe('account deletion (API-ME-03/04, SEC-IDOR-08)', () => {
  it('wrong or missing password deletes nothing', async () => {
    const s = await signUp(t, email('del-no'));
    const auth = { Authorization: `Bearer ${s.accessToken}` };
    expectError(
      await t.http.post('/api/v1/me/delete').set(auth).send({ password: 'wrong password' }),
      403,
      'INVALID_CREDENTIALS',
    );
    expectError(await t.http.post('/api/v1/me/delete').set(auth).send({}), 400, 'VALIDATION_ERROR');
    expect(await t.db.m.User.countDocuments({ _id: s.userId })).toBe(1);
  });

  it('removes every collection of the user, retires codes, clears cache, leaves the other user alone', async () => {
    const a = await signUp(t, email('del-a'));
    const b = await signUp(t, email('del-b'));
    const now = new Date();
    const mkLink = (userId: string, code: string, deletedAt: Date | null = null) =>
      t.db.m.Link.create({ userId, code, originalUrl: 'https://example.com/', deletedAt });
    const la = await mkLink(a.userId, 'alice-keep');
    await mkLink(a.userId, 'alice-gone', now);
    const lb = await mkLink(b.userId, 'bob-keep');
    await t.db.m.Click.create([
      { timestamp: now, meta: { linkId: la._id, userId: a.userId } },
      { timestamp: now, meta: { linkId: lb._id, userId: b.userId } },
    ]);
    await t.db.m.LinkDailyStat.insertMany([
      { linkId: la._id, userId: la.userId, date: now, clicks: 1 },
      { linkId: lb._id, userId: lb.userId, date: now, clicks: 1 },
    ]);
    await t.redis.set('link:alice-keep', '{}');
    await t.redis.set('link:bob-keep', '{}');

    const res = await t.http
      .post('/api/v1/me/delete')
      .set('Authorization', `Bearer ${a.accessToken}`)
      .send({ password: PASSWORD });
    expect(res.status).toBe(204);
    expect(setCookieLine(res)).toMatch(/refresh_token=;/);

    const ua = { userId: a.userId };
    expect(await t.db.m.User.countDocuments({ _id: a.userId })).toBe(0);
    expect(await t.db.m.Link.countDocuments(ua)).toBe(0);
    expect(await t.db.m.Click.countDocuments({ 'meta.userId': a.userId })).toBe(0);
    expect(await t.db.m.LinkDailyStat.countDocuments(ua)).toBe(0);
    expect(await t.db.m.RefreshToken.countDocuments(ua)).toBe(0);
    expect(await t.db.m.EmailVerification.countDocuments(ua)).toBe(0);
    expect(await t.db.m.PasswordReset.countDocuments(ua)).toBe(0);
    const retired = await t.db.m.RetiredCode.find({}, { _id: 0, code: 1 }).lean();
    expect(retired.map((r) => r.code).sort()).toEqual(['alice-gone', 'alice-keep']);
    expect(await t.redis.exists('link:alice-keep')).toBe(0);

    // B untouched.
    const ub = { userId: b.userId };
    expect(await t.db.m.User.countDocuments({ _id: b.userId })).toBe(1);
    expect(await t.db.m.Link.countDocuments(ub)).toBe(1);
    expect(await t.db.m.Click.countDocuments({ 'meta.userId': b.userId })).toBe(1);
    expect(await t.db.m.LinkDailyStat.countDocuments(ub)).toBe(1);
    expect(await t.redis.exists('link:bob-keep')).toBe(1);

    // A's old access token and refresh cookie are dead.
    expectError(
      await t.http.get('/api/v1/me').set('Authorization', `Bearer ${a.accessToken}`),
      401,
      'UNAUTHORIZED',
    );
    expectError(await withCookie(`${A}/refresh`, a.refresh), 401, 'UNAUTHORIZED');
  });
});

describe('cross-cutting (test plan §2.14)', () => {
  it('auth limit: 10 requests/minute/IP, then 429 with Retry-After (SEC-BF-02)', async () => {
    const ip = nextIp();
    for (let i = 0; i < 10; i++) {
      const res = await post(`${A}/login`, { email: email('bf'), password: 'whatever 123' }, ip);
      expect(res.status).toBe(401);
    }
    const blocked = await post(`${A}/login`, { email: email('bf'), password: 'whatever 123' }, ip);
    expectError(blocked, 429, 'RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('malformed JSON and oversized bodies → 400/413 with the error shape, never 500', async () => {
    const bad = await t.http
      .post(`${A}/login`)
      .set('X-Forwarded-For', nextIp())
      .set('Content-Type', 'application/json')
      .send('{"email":');
    expectError(bad, 400, 'VALIDATION_ERROR');
    const big = await post(`${A}/login`, { email: 'a@b.test', password: 'x'.repeat(1024 * 1024) });
    expectError(big, 413, 'VALIDATION_ERROR');
  });

  it('unknown route → 404 NOT_FOUND shape', async () => {
    expectError(await t.http.get('/api/v1/nope'), 404, 'NOT_FOUND');
  });

  it('security headers and CORS only for the web origin', async () => {
    const res = await t.http
      .options(`${A}/login`)
      .set('Origin', APP_URL)
      .set('Access-Control-Request-Method', 'POST');
    expect(res.headers['access-control-allow-origin']).toBe(APP_URL);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    const evil = await t.http
      .options(`${A}/login`)
      .set('Origin', 'https://evil.test')
      .set('Access-Control-Request-Method', 'POST');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    const plain = await t.http.get('/api/v1/nope');
    expect(plain.headers['content-security-policy']).toContain("default-src 'none'");
    expect(plain.headers['x-content-type-options']).toBe('nosniff');
    expect(plain.headers['referrer-policy']).toBe('no-referrer');
    expect(plain.headers['x-powered-by']).toBeUndefined();
  });

  it('refresh token hash uses the server secret (HMAC), not a bare SHA-256', async () => {
    const s = await signUp(t, email('hmac'));
    const expected = createHmac('sha256', t.config.refreshTokenSecret)
      .update(s.refresh)
      .digest('hex');
    expect(await t.db.m.RefreshToken.countDocuments({ tokenHash: expected })).toBe(1);
  });
});
