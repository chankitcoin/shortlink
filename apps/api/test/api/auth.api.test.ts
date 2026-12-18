/** Auth API (test-plan §2.1–2.6, ARCHITECTURE §4, §5, §9.1–9.2, §10.4). */
import {
  api,
  APP_URL,
  CAPTCHA_OK,
  ApiContext,
  bearer,
  CAPTCHA_BAD,
  createLink,
  createUser,
  describeApi,
  expectError,
  expectNoLeak,
  login,
  PASSWORD,
  rawRefreshCookieHeader,
  refreshCookie,
  register,
  startApi,
  uniqueEmail,
  withCookie,
} from './harness';

let ctx: ApiContext;

describeApi('Auth API', () => {
  beforeAll(async () => {
    ctx = await startApi();
  });
  afterAll(async () => {
    await ctx?.close();
  });
  beforeEach(async () => {
    await ctx.reset();
  });

  describe('POST /auth/register', () => {
    it('API-REG-01: 201 {user}, not verified, one verification mail, no secrets', async () => {
      const email = uniqueEmail();
      const res = await register(ctx, { email });
      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({ email, emailVerified: false, role: 'user' });
      expect(res.body.user).not.toHaveProperty('passwordHash');
      expectNoLeak(res);
      expect(ctx.mail.to(email)).toHaveLength(1);
      expect(ctx.mail.lastToken(email, /^verify-email/)).toBeTruthy();
    });

    it('API-REG-01b: mail links open the web pages /auth/verify-email and /auth/reset-password', async () => {
      const u = await createUser(ctx);
      const verify = ctx.mail.to(u.email).find((m) => m.kind === 'verify-email')!;
      expect(verify.text).toContain(`${APP_URL}/auth/verify-email?token=`);
      await ctx.http
        .post(api('/auth/forgot-password'))
        .send({ email: u.email, captchaToken: CAPTCHA_OK });
      const reset = ctx.mail.to(u.email).find((m) => m.kind === 'password-reset')!;
      expect(reset.text).toContain(`${APP_URL}/auth/reset-password?token=`);
    });

    it('API-REG-02: password 9 chars -> 400, 10 chars -> 201', async () => {
      expectError(await register(ctx, { password: '123456789' }), 400, 'VALIDATION_ERROR');
      expect((await register(ctx, { password: '1234567890' })).status).toBe(201);
    });

    it.each([['not-an-email'], [''], [`${'a'.repeat(250)}@example.test`]])(
      'API-REG-03: invalid email %p -> 400 VALIDATION_ERROR',
      async (email) => {
        expectError(await register(ctx, { email }), 400, 'VALIDATION_ERROR');
      },
    );

    it('API-REG-04 / SEC-ENUM-04: duplicate email -> same 201 shape, no new account, owner notified', async () => {
      const email = uniqueEmail('dup');
      const first = await register(ctx, { email, name: 'Owner' });
      expect(first.status).toBe(201);
      await ctx.flushRedis();
      const mailsBefore = ctx.mail.to(email).length;

      const again = await register(ctx, {
        email: `  ${email.toUpperCase()}  `,
        password: 'another-pass-123',
        name: 'Intruder',
      });
      expect(again.status).toBe(201);
      expect(Object.keys(again.body).sort()).toEqual(Object.keys(first.body).sort());
      expect(Object.keys(again.body.user).sort()).toEqual(Object.keys(first.body.user).sort());
      expect(again.body.user.emailVerified).toBe(false);

      const users = await ctx.db.collection('users').find({ email }).toArray();
      expect(users).toHaveLength(1);
      expect(users[0]!.name).toBe('Owner');
      expect(ctx.mail.to(email).length).toBe(mailsBefore + 1); // notice to the existing owner
      // the intruder's password was not applied to the existing account
      expect((await login(ctx, email, 'another-pass-123')).status).toBe(401);
    });

    it('API-REG-05: missing or failing captcha -> CAPTCHA_FAILED, no user', async () => {
      const email = uniqueEmail();
      expectError(await register(ctx, { email, captchaToken: CAPTCHA_BAD }), 403, 'CAPTCHA_FAILED');
      const noCaptcha = await ctx.http
        .post(api('/auth/register'))
        .send({ email, password: PASSWORD, name: 'x' });
      expect([400, 403]).toContain(noCaptcha.status);
      expect(await ctx.db.collection('users').countDocuments({ email })).toBe(0);
    });

    it('API-REG-06: extra fields (role, emailVerified) -> 400, never admin', async () => {
      const email = uniqueEmail();
      const res = await register(ctx, { email, role: 'admin', emailVerified: true } as never);
      expectError(res, 400, 'VALIDATION_ERROR');
      expect(await ctx.db.collection('users').countDocuments({ role: 'admin' })).toBe(0);
    });

    it('API-REG-08: password stored as argon2id', async () => {
      const email = uniqueEmail();
      await register(ctx, { email });
      const u = await ctx.db.collection('users').findOne({ email });
      expect(String(u?.passwordHash)).toMatch(/^\$argon2id\$/);
    });
  });

  describe('POST /auth/verify-email, /auth/resend-verification', () => {
    it('API-VER-01/02/03: token verifies once, stored hashed', async () => {
      const email = uniqueEmail();
      await register(ctx, { email });
      const token = ctx.mail.lastToken(email, /^verify-email/);
      const stored = await ctx.db.collection('emailVerifications').find({}).toArray();
      expect(JSON.stringify(stored)).not.toContain(token);

      expect(
        (await ctx.http.post(api('/auth/verify-email')).send({ token, password: PASSWORD })).status,
      ).toBe(204);
      const u = await ctx.db.collection('users').findOne({ email });
      expect(u?.emailVerified).toBe(true);
      expectError(
        await ctx.http.post(api('/auth/verify-email')).send({ token, password: PASSWORD }),
        400,
        'TOKEN_INVALID',
      );
      expectError(
        await ctx.http
          .post(api('/auth/verify-email'))
          .send({ token: 'x'.repeat(43), password: PASSWORD }),
        400,
        'TOKEN_INVALID',
      );
    });

    it('SEC-EV-02/03: a token is at least 128 bits, unique, and verifies only its own account', async () => {
      const [a, b] = [uniqueEmail(), uniqueEmail()];
      await register(ctx, { email: a });
      await register(ctx, { email: b });
      const token = ctx.mail.lastToken(a, /^verify-email/);
      expect(Buffer.from(token, 'base64url').length).toBeGreaterThanOrEqual(16);
      expect(ctx.mail.lastToken(b, /^verify-email/)).not.toBe(token);
      expect(
        (await ctx.http.post(api('/auth/verify-email')).send({ token, password: PASSWORD })).status,
      ).toBe(204);
      const verified = async (email: string) =>
        (await ctx.db.collection('users').findOne({ email }))?.emailVerified;
      expect(await verified(a)).toBe(true);
      expect(await verified(b)).toBe(false);
    });

    it('API-VER-02: expired token -> 400 TOKEN_EXPIRED', async () => {
      const email = uniqueEmail();
      await register(ctx, { email });
      const token = ctx.mail.lastToken(email, /^verify-email/);
      await ctx.db
        .collection('emailVerifications')
        .updateMany({}, { $set: { expiresAt: new Date(Date.now() - 60_000) } });
      expectError(
        await ctx.http.post(api('/auth/verify-email')).send({ token, password: PASSWORD }),
        400,
        'TOKEN_EXPIRED',
      );
    });

    it('API-VER-04 / SEC-ENUM-02: resend answers 204 the same for known, unknown and verified emails', async () => {
      const known = uniqueEmail();
      await register(ctx, { email: known });
      const verified = await createUser(ctx);
      const answers = [];
      for (const email of [known, uniqueEmail('nobody'), verified.email]) {
        const res = await ctx.http
          .post(api('/auth/resend-verification'))
          .send({ email, captchaToken: 'test-captcha-pass' });
        answers.push({ status: res.status, body: res.text });
      }
      expect(answers.every((a) => a.status === 204)).toBe(true);
      expect(new Set(answers.map((a) => a.body)).size).toBe(1);
    });

    it('API-VER-05: resend with failing captcha -> CAPTCHA_FAILED', async () => {
      const res = await ctx.http
        .post(api('/auth/resend-verification'))
        .send({ email: uniqueEmail(), captchaToken: CAPTCHA_BAD });
      expectError(res, 403, 'CAPTCHA_FAILED');
    });
  });

  describe('POST /auth/login', () => {
    it('API-LOG-01: 200 {accessToken,user} + refresh_token cookie with the right flags', async () => {
      const u = await createUser(ctx);
      const res = await login(ctx, u.email);
      expect(res.status).toBe(200);
      expect(typeof res.body.accessToken).toBe('string');
      expect(res.body.user.email).toBe(u.email);
      const cookie = rawRefreshCookieHeader(res)!;
      expect(cookie).toBeDefined();
      expect(cookie).toMatch(/;\s*HttpOnly/i);
      expect(cookie).toMatch(/;\s*Secure/i);
      expect(cookie).toMatch(/;\s*SameSite=Lax/i);
      expect(cookie).toMatch(/;\s*Path=\/api\/v1\/auth(;|$)/i);
      const maxAge = /Max-Age=(\d+)/i.exec(cookie)?.[1];
      const expires = /Expires=([^;]+)/i.exec(cookie)?.[1];
      const seconds = maxAge ? Number(maxAge) : (new Date(expires!).getTime() - Date.now()) / 1000;
      expect(seconds).toBeGreaterThan(29 * 86400);
      expect(seconds).toBeLessThanOrEqual(30 * 86400 + 5);
    });

    it('API-LOG-02 / SEC-ENUM-03: wrong password and unknown email give the identical 401', async () => {
      const u = await createUser(ctx);
      const wrong = await login(ctx, u.email, 'wrong-password-1');
      const unknown = await login(ctx, uniqueEmail('ghost'), 'wrong-password-1');
      expectError(wrong, 401, 'INVALID_CREDENTIALS');
      expectError(unknown, 401, 'INVALID_CREDENTIALS');
      expect(unknown.body).toEqual(wrong.body);
      expect(refreshCookie(wrong)).toBeNull();
    });

    it('API-LOG-03: unverified user can log in but POST /links -> 403 EMAIL_NOT_VERIFIED', async () => {
      const u = await createUser(ctx, { verified: false });
      const me = await ctx.http.get(api('/me')).set(bearer(u.accessToken));
      expect(me.status).toBe(200);
      expect(me.body.user.emailVerified).toBe(false);
      expectError(
        await createLink(ctx, u, { originalUrl: 'https://example.com' }),
        403,
        'EMAIL_NOT_VERIFIED',
      );
      expect((await ctx.http.get(api('/links')).set(bearer(u.accessToken))).status).toBe(200);
    });

    it('API-LOG-04 / SEC-BF-01: 5 failures in 15 min lock email+IP -> 423 ACCOUNT_LOCKED even with the right password', async () => {
      const u = await createUser(ctx);
      for (let i = 0; i < 5; i++) {
        expectError(await login(ctx, u.email, `bad-password-${i}`), 401, 'INVALID_CREDENTIALS');
      }
      expectError(await login(ctx, u.email), 423, 'ACCOUNT_LOCKED');
    });

    it('SEC-BF-04: lockout does not reveal whether the email exists', async () => {
      const ghost = uniqueEmail('ghost');
      for (let i = 0; i < 5; i++) await login(ctx, ghost, `bad-password-${i}`);
      expectError(await login(ctx, ghost, 'bad-password-x'), 423, 'ACCOUNT_LOCKED');
    });

    it('API-LOG-06: forged JWTs are rejected', async () => {
      const u = await createUser(ctx);
      const [h, p] = u.accessToken.split('.');
      const payload = JSON.parse(Buffer.from(p!, 'base64url').toString());
      const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${p}.`;
      const tampered = `${h}.${Buffer.from(JSON.stringify({ ...payload, sub: '0'.repeat(24) })).toString('base64url')}.${u.accessToken.split('.')[2]}`;
      for (const token of [none, tampered, 'garbage', `${u.accessToken}x`]) {
        expectError(await ctx.http.get(api('/me')).set(bearer(token)), 401, 'UNAUTHORIZED');
      }
    });
  });

  describe('POST /auth/refresh, /auth/logout', () => {
    it('API-REF-01: rotates the refresh token', async () => {
      const u = await createUser(ctx);
      const res = await ctx.http.post(api('/auth/refresh')).set(withCookie(u.refresh));
      expect(res.status).toBe(200);
      expect(typeof res.body.accessToken).toBe('string');
      const next = refreshCookie(res);
      expect(next).toBeTruthy();
      expect(next).not.toBe(u.refresh);
    });

    it('API-REF-02: missing or garbage cookie -> 401', async () => {
      expectError(await ctx.http.post(api('/auth/refresh')), 401, 'UNAUTHORIZED');
      expectError(
        await ctx.http.post(api('/auth/refresh')).set(withCookie('garbage')),
        401,
        'UNAUTHORIZED',
      );
    });

    const refresh = (token: string) => ctx.http.post(api('/auth/refresh')).set(withCookie(token));
    /** Moves the rotation time of every rotated token back, as if `ms` had passed. */
    const ageRotation = (ms: number) =>
      ctx.db
        .collection('refreshTokens')
        .updateMany(
          { rotatedAt: { $ne: null } },
          { $set: { rotatedAt: new Date(Date.now() - ms) } },
        );

    it('API-REF-03 / SEC-RT-01: reusing a rotated token after the grace window revokes the whole family', async () => {
      const u = await createUser(ctx);
      const r1 = await refresh(u.refresh);
      const t2 = refreshCookie(r1)!;
      await ageRotation(11_000);
      // attacker replays the old token 11 s later
      expect((await refresh(u.refresh)).status).toBe(401);
      // the legitimate newer token is now dead too
      expect((await refresh(t2)).status).toBe(401);
      const live = await ctx.db.collection('refreshTokens').countDocuments({ revokedAt: null });
      expect(live).toBe(0);
    });

    it('API-REF-07: reuse inside the 10 s grace window gets a new token in the same family, nothing revoked', async () => {
      const u = await createUser(ctx);
      const r1 = await refresh(u.refresh);
      const t2 = refreshCookie(r1)!;
      await ageRotation(9_000);
      const r2 = await refresh(u.refresh);
      expect(r2.status).toBe(200);
      expect(typeof r2.body.accessToken).toBe('string');
      const t3 = refreshCookie(r2)!;
      expect(t3).toBeTruthy();
      expect(t3).not.toBe(t2);
      const docs = await ctx.db.collection('refreshTokens').find({}).toArray();
      expect(new Set(docs.map((d) => String(d.familyId))).size).toBe(1);
      expect(docs.every((d) => d.familyRevokedAt === null)).toBe(true);
      // both tabs keep a working session
      expect((await refresh(t2)).status).toBe(200);
      expect((await refresh(t3)).status).toBe(200);
    });

    it('API-REF-06: two parallel refreshes with one cookie (two tabs) both succeed and both stay usable', async () => {
      const u = await createUser(ctx);
      const [a, b] = await Promise.all([refresh(u.refresh), refresh(u.refresh)]);
      expect([a.status, b.status]).toEqual([200, 200]);
      const tokens = [a, b].map((r) => refreshCookie(r)!);
      expect(tokens[0]).not.toBe(tokens[1]);
      for (const t of tokens) {
        await ctx.flushRedis();
        expect((await refresh(t)).status).toBe(200);
      }
    });

    it('API-REF-08: a burst on one token is capped at 1 + 2 tokens and does not revoke the family', async () => {
      const u = await createUser(ctx);
      const results = await Promise.all(Array.from({ length: 6 }, () => refresh(u.refresh)));
      const ok = results.filter((r) => r.status === 200);
      expect(ok).toHaveLength(3);
      for (const r of results.filter((x) => x.status !== 200)) {
        expectError(r, 401, 'UNAUTHORIZED');
      }
      const old = await ctx.db.collection('refreshTokens').findOne({ graceIssues: { $gt: 0 } });
      expect(old?.graceIssues).toBe(2);
      // the extra requests were refused without killing the session
      for (const r of ok) {
        await ctx.flushRedis();
        expect((await refresh(refreshCookie(r)!)).status).toBe(200);
      }
    });

    it('API-REF-09: logout or reuse revocation also closes the grace window', async () => {
      const u = await createUser(ctx);
      const t2 = refreshCookie(await refresh(u.refresh))!;
      expect((await ctx.http.post(api('/auth/logout')).set(withCookie(t2))).status).toBe(204);
      // within 10 s, but the session was ended: no new token
      expectError(await refresh(u.refresh), 401, 'UNAUTHORIZED');
      const live = await ctx.db
        .collection('refreshTokens')
        .countDocuments({ $or: [{ revokedAt: null }, { familyRevokedAt: null }] });
      expect(live).toBe(0);
    });

    it('API-REF-05: logout clears the cookie and kills the refresh token', async () => {
      const u = await createUser(ctx);
      const out = await ctx.http.post(api('/auth/logout')).set(withCookie(u.refresh));
      expect(out.status).toBe(204);
      const cleared = rawRefreshCookieHeader(out);
      expect(cleared).toMatch(/refresh_token=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i);
      expect((await ctx.http.post(api('/auth/refresh')).set(withCookie(u.refresh))).status).toBe(
        401,
      );
    });

    it('SEC-RT-03: refresh tokens are stored hashed', async () => {
      const u = await createUser(ctx);
      const docs = await ctx.db.collection('refreshTokens').find({}).toArray();
      expect(docs.length).toBeGreaterThan(0);
      expect(JSON.stringify(docs)).not.toContain(u.refresh);
    });
  });

  describe('POST /auth/forgot-password, /auth/reset-password', () => {
    const forgot = (email: string, captchaToken = 'test-captcha-pass') =>
      ctx.http.post(api('/auth/forgot-password')).send({ email, captchaToken });

    it('API-PW-01 / SEC-ENUM-01: same 204 for known and unknown emails, mail only to the known one', async () => {
      const u = await createUser(ctx);
      const before = ctx.mail.outbox.length;
      const a = await forgot(u.email);
      const b = await forgot(uniqueEmail('nobody'));
      expect(a.status).toBe(204);
      expect(b.status).toBe(204);
      expect(a.text).toBe(b.text);
      expect(ctx.mail.outbox.length).toBe(before + 1);
    });

    it('API-PW-02: failing captcha -> CAPTCHA_FAILED', async () => {
      expectError(await forgot(uniqueEmail(), CAPTCHA_BAD), 403, 'CAPTCHA_FAILED');
    });

    it('API-PW-03 / SEC-RT-04: reset changes the password and revokes every refresh token', async () => {
      const u = await createUser(ctx);
      await forgot(u.email);
      const token = ctx.mail.lastToken(u.email, /^password-reset/);
      const res = await ctx.http
        .post(api('/auth/reset-password'))
        .send({ token, newPassword: 'brand-new-pass-1' });
      expect(res.status).toBe(204);
      await ctx.flushRedis();
      expect((await login(ctx, u.email, 'brand-new-pass-1')).status).toBe(200);
      expect((await login(ctx, u.email, u.password)).status).toBe(401);
      expect((await ctx.http.post(api('/auth/refresh')).set(withCookie(u.refresh))).status).toBe(
        401,
      );
    });

    it('API-PW-03b: a token rotated just before the reset cannot use the grace window', async () => {
      const u = await createUser(ctx);
      const r1 = await ctx.http.post(api('/auth/refresh')).set(withCookie(u.refresh));
      expect(r1.status).toBe(200);
      await forgot(u.email);
      const token = ctx.mail.lastToken(u.email, /^password-reset/);
      await ctx.http
        .post(api('/auth/reset-password'))
        .send({ token, newPassword: 'brand-new-pass-1' })
        .expect(204);
      await ctx.flushRedis();
      expect((await ctx.http.post(api('/auth/refresh')).set(withCookie(u.refresh))).status).toBe(
        401,
      );
      expect(
        (await ctx.http.post(api('/auth/refresh')).set(withCookie(refreshCookie(r1)!))).status,
      ).toBe(401);
    });

    it('API-PW-04: reused, wrong or expired token -> 400', async () => {
      const u = await createUser(ctx);
      await forgot(u.email);
      const token = ctx.mail.lastToken(u.email, /^password-reset/);
      const reset = (t: string) =>
        ctx.http
          .post(api('/auth/reset-password'))
          .send({ token: t, newPassword: 'brand-new-pass-1' });
      expect((await reset(token)).status).toBe(204);
      expectError(await reset(token), 400, 'TOKEN_INVALID');
      expectError(await reset('y'.repeat(43)), 400, 'TOKEN_INVALID');

      await forgot(u.email);
      const t2 = ctx.mail.lastToken(u.email, /^password-reset/);
      await ctx.db
        .collection('passwordResets')
        .updateMany({}, { $set: { expiresAt: new Date(Date.now() - 60_000) } });
      expectError(await reset(t2), 400, 'TOKEN_EXPIRED');
    });

    it('API-PW-05: new password shorter than 10 -> VALIDATION_ERROR', async () => {
      const u = await createUser(ctx);
      await forgot(u.email);
      const token = ctx.mail.lastToken(u.email, /^password-reset/);
      expectError(
        await ctx.http.post(api('/auth/reset-password')).send({ token, newPassword: 'short' }),
        400,
        'VALIDATION_ERROR',
      );
    });

    it('API-PW-07: reset link uses APP_URL, not the Host header', async () => {
      const u = await createUser(ctx);
      await ctx.http
        .post(api('/auth/forgot-password'))
        .set('Host', 'evil.test')
        .set('X-Forwarded-Host', 'evil.test')
        .send({ email: u.email, captchaToken: 'test-captcha-pass' });
      const mail = ctx.mail.to(u.email).pop()!;
      expect(`${mail.text}${mail.html ?? ''}`).not.toContain('evil.test');
      expect(`${mail.text}${mail.html ?? ''}`).toContain('https://short.macdev.online');
    });
  });

  describe('GET /me, POST /me/delete (§10.4)', () => {
    it('API-ME-01/02: /me needs a token and never returns secrets', async () => {
      const u = await createUser(ctx);
      const me = await ctx.http.get(api('/me')).set(bearer(u.accessToken));
      expect(me.status).toBe(200);
      expect(me.body.user.id).toBe(u.id);
      expectNoLeak(me);
      expectError(await ctx.http.get(api('/me')), 401, 'UNAUTHORIZED');
    });

    it('API-ME-04: wrong or missing password deletes nothing', async () => {
      const u = await createUser(ctx);
      const wrong = await ctx.http
        .post(api('/me/delete'))
        .set(bearer(u.accessToken))
        .send({ password: 'wrong-password-1' });
      // 403, not 401: the web app must not treat a wrong password as a lost session (ไผ่, 2026-12-17)
      expectError(wrong, 403, 'INVALID_CREDENTIALS');
      expectError(
        await ctx.http.post(api('/me/delete')).set(bearer(u.accessToken)).send({}),
        400,
        'VALIDATION_ERROR',
      );
      expect(await ctx.db.collection('users').countDocuments({ email: u.email })).toBe(1);
    });

    it('DELETE /me is gone (moved to POST /me/delete)', async () => {
      const u = await createUser(ctx);
      const res = await ctx.http
        .delete(api('/me'))
        .set(bearer(u.accessToken))
        .send({ password: u.password });
      expect([404, 405]).toContain(res.status);
      expect(await ctx.db.collection('users').countDocuments({ email: u.email })).toBe(1);
    });
    // Full deletion (all collections, retiredCodes, other user untouched) is in security/account-deletion.api.test.ts
  });
});
