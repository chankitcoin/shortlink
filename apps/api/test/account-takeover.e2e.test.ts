import { CaptchaVerifier, TurnstileVerifier } from '../src/captcha/captcha';
import { AppConfig, TURNSTILE_TEST_SECRET_PASS } from '../src/config/app-config';
import {
  CAPTCHA_OK,
  nextIp,
  PASSWORD,
  refreshCookie,
  startApp,
  TestApp,
  tokenFromMail,
} from './app-helpers';

/** Regression tests for the "not fixed yet" list of the security review (PR #32). */
const A = '/api/v1/auth';
const OWNER_PASSWORD = 'the real owner password';
let t: TestApp;
let n = 0;
const email = (tag: string) => `${tag}-${++n}@takeover.test`;

beforeAll(async () => {
  t = await startApp();
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await t?.close();
});

const post = (path: string, body: object, ip = nextIp()) =>
  t.http.post(path).set('X-Forwarded-For', ip).send(body);
const register = (e: string) =>
  post(`${A}/register`, { email: e, password: PASSWORD, name: 'x', captchaToken: CAPTCHA_OK });
const login = (e: string, password: string, extra: object = {}, ip?: string) =>
  post(`${A}/login`, { email: e, password, ...extra }, ip);
const withCookie =
  (path: string) =>
  (cookie: string, ip = nextIp()) =>
    t.http
      .post(`${A}/${path}`)
      .set('X-Forwarded-For', ip)
      .set('Cookie', `refresh_token=${cookie}`)
      .send();
const refresh = withCookie('refresh');
const logout = withCookie('logout');
const isVerified = async (e: string) =>
  (await t.db.m.User.findOne({ email: e }).lean())?.emailVerified;

describe('sign-up with somebody else’s address (API-VER-07)', () => {
  it('the mailed link alone does not verify an account whose password a stranger chose', async () => {
    const e = email('victim');
    await register(e); // the attacker, with PASSWORD
    const token = tokenFromMail(t.mail, e, 'verify-email');

    const linkOnly = await post(`${A}/verify-email`, { token });
    expect(linkOnly.status).toBe(400);
    expect(linkOnly.body.error.code).toBe('VALIDATION_ERROR');
    const guess = await post(`${A}/verify-email`, { token, password: OWNER_PASSWORD });
    expect(guess.status).toBe(403);
    expect(guess.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(await isVerified(e)).toBe(false);
  });

  it('the owner takes the account with "forgot password"; the stranger loses password and sessions', async () => {
    const e = email('owner');
    await register(e);
    const stranger = await login(e, PASSWORD);
    expect(stranger.status).toBe(200);

    await post(`${A}/forgot-password`, { email: e, captchaToken: CAPTCHA_OK });
    const token = tokenFromMail(t.mail, e, 'password-reset');
    const reset = await post(`${A}/reset-password`, { token, newPassword: OWNER_PASSWORD });
    expect(reset.status).toBe(204);

    expect(await isVerified(e)).toBe(true);
    expect((await login(e, PASSWORD)).status).toBe(401);
    expect((await refresh(refreshCookie(stranger)!)).status).toBe(401);
    expect((await login(e, OWNER_PASSWORD)).body.user.emailVerified).toBe(true);
  });

  it('a typo does not use up the link, and the right password then verifies', async () => {
    const e = email('typo');
    await register(e);
    const token = tokenFromMail(t.mail, e, 'verify-email');
    expect((await post(`${A}/verify-email`, { token, password: 'typo' })).status).toBe(403);
    expect((await post(`${A}/verify-email`, { token, password: PASSWORD })).status).toBe(204);
    expect(await isVerified(e)).toBe(true);
    const again = await post(`${A}/verify-email`, { token, password: PASSWORD });
    expect(again.body.error.code).toBe('TOKEN_INVALID');
  });

  it('5 wrong passwords lock the check, whatever the IP, and not the login', async () => {
    const e = email('verifylock');
    await register(e);
    const token = tokenFromMail(t.mail, e, 'verify-email');
    for (let i = 0; i < 5; i += 1) {
      expect((await post(`${A}/verify-email`, { token, password: `no-${i}` })).status).toBe(403);
    }
    const locked = await post(`${A}/verify-email`, { token, password: PASSWORD });
    expect(locked.status).toBe(423);
    expect(locked.body.error.message).toMatch(/verif/i);
    expect(await isVerified(e)).toBe(false);
    expect((await login(e, PASSWORD)).status).toBe(200);
  });
});

describe('guessing one account from many IPs (SEC-BF-05)', () => {
  /** 10 wrong passwords, each from its own IP. */
  const spread = async (e: string) => {
    for (let i = 0; i < 10; i += 1) expect((await login(e, `guess number ${i}`)).status).toBe(401);
  };

  it('after 10 failures the next try needs a captcha, from any IP; the owner still gets in', async () => {
    const e = email('spread');
    await register(e);
    await spread(e);

    const ownerIp = nextIp();
    const asked = await login(e, PASSWORD, {}, ownerIp);
    expect(asked.status).toBe(403);
    expect(asked.body.error.code).toBe('CAPTCHA_REQUIRED');
    const failed = await login(e, PASSWORD, { captchaToken: 'bad' }, ownerIp);
    expect(failed.status).toBe(403);
    expect(failed.body.error.code).toBe('CAPTCHA_FAILED');
    const solved = await login(e, PASSWORD, { captchaToken: CAPTCHA_OK }, ownerIp);
    expect(solved.status).toBe(200);
    // A real login clears the count.
    expect((await login(e, PASSWORD)).status).toBe(200);
  });

  it('being asked for a captcha does not use up the 5 tries of the email+IP lock', async () => {
    const e = email('asked');
    await register(e);
    await spread(e);
    const ip = nextIp();
    for (let i = 0; i < 6; i += 1) {
      expect((await login(e, PASSWORD, {}, ip)).body.error.code).toBe('CAPTCHA_REQUIRED');
    }
    expect((await login(e, PASSWORD, { captchaToken: CAPTCHA_OK }, ip)).status).toBe(200);
  });

  it('a captcha does not lift the email+IP lock', async () => {
    const e = email('both');
    await register(e);
    const ip = nextIp();
    for (let i = 0; i < 5; i += 1) await login(e, 'wrong', {}, ip);
    expect((await login(e, PASSWORD, { captchaToken: CAPTCHA_OK }, ip)).status).toBe(423);
  });

  it('an unknown email gets exactly the same answers', async () => {
    const known = email('known');
    await register(known);
    const ghost = email('ghost');
    await spread(known);
    await spread(ghost);
    const [a, b] = [await login(known, 'nope'), await login(ghost, 'nope')];
    expect(a.body.error.code).toBe('CAPTCHA_REQUIRED');
    expect({ status: b.status, body: b.body }).toEqual({ status: a.status, body: a.body });
    const ok = { captchaToken: CAPTCHA_OK };
    const [c, d] = [await login(known, 'nope', ok), await login(ghost, 'nope', ok)];
    expect(c.status).toBe(401);
    expect({ status: d.status, body: d.body }).toEqual({ status: c.status, body: c.body });
  });
});

describe('Turnstile result (SEC-CAP-04)', () => {
  const verifier = (turnstileSecret: string) =>
    new TurnstileVerifier({ turnstileSecret, shortHost: 'short.test' } as AppConfig);
  const cloudflareSays = (body: object) =>
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(body));
  const good = { success: true, hostname: 'short.test', action: 'login' };

  it('accepts a token solved on our host for this action', async () => {
    cloudflareSays(good);
    expect(await verifier('a-real-secret').verify('tok', '1.2.3.4', 'login')).toBe(true);
  });

  it.each([
    ['another host', { ...good, hostname: 'evil.test' }],
    ['another form', { ...good, action: 'register' }],
    ['no hostname', { success: true, action: 'login' }],
    ['no action', { success: true, hostname: 'short.test' }],
    ['a failed challenge', { ...good, success: false }],
  ])('refuses %s', async (_, body) => {
    cloudflareSays(body);
    expect(await verifier('a-real-secret').verify('tok', '1.2.3.4', 'login')).toBe(false);
  });

  it('Cloudflare’s test keys answer with their own host, so they keep working', async () => {
    cloudflareSays({ success: true, hostname: 'example.com' });
    expect(await verifier(TURNSTILE_TEST_SECRET_PASS).verify('tok', '1.2.3.4', 'login')).toBe(true);
  });

  it.each([
    ['register', { password: PASSWORD, name: 'x' }],
    ['resend-verification', {}],
    ['forgot-password', {}],
  ])('POST /auth/%s asks for its own action', async (path, extra) => {
    const verify = jest.spyOn(t.app.get(CaptchaVerifier), 'verify');
    await post(`${A}/${path}`, { email: email('act'), captchaToken: CAPTCHA_OK, ...extra });
    expect(verify).toHaveBeenCalledWith(CAPTCHA_OK, expect.any(String), path);
  });
});

describe('one office behind one IP (SEC-RL-07)', () => {
  it('30 session refreshes a minute do not hit the 10/min limit, nor use it up', async () => {
    const e = email('office');
    await register(e);
    const ip = nextIp();
    let cookie = refreshCookie(await login(e, PASSWORD))!;
    for (let i = 0; i < 30; i += 1) {
      const res = await refresh(cookie, ip);
      expect(res.status).toBe(200);
      cookie = refreshCookie(res)!;
    }
    expect((await login(e, PASSWORD, {}, ip)).status).toBe(200);
  });

  it('logins of others do not block a refresh; refresh still has its own limit', async () => {
    const e = email('office2');
    await register(e);
    const ip = nextIp();
    const cookie = refreshCookie(await login(e, PASSWORD))!;
    for (let i = 0; i < 10; i += 1) await login(email('colleague'), 'wrong', {}, ip);
    expect((await login(e, PASSWORD, {}, ip)).status).toBe(429);
    expect((await refresh(cookie, ip)).status).toBe(200);

    const codes: number[] = [];
    for (let i = 0; i < 120; i += 1) codes.push((await refresh('x', ip)).status);
    expect(codes.filter((c) => c === 401)).toHaveLength(119);
    expect(codes.at(-1)).toBe(429);
  });

  it('logins of others do not block a logout; the session really ends', async () => {
    const e = email('kiosk');
    await register(e);
    const ip = nextIp();
    const cookie = refreshCookie(await login(e, PASSWORD))!;
    for (let i = 0; i < 10; i += 1) await login(email('colleague'), 'wrong', {}, ip);
    expect((await login(e, PASSWORD, {}, ip)).status).toBe(429);

    expect((await logout(cookie, ip)).status).toBe(204);
    expect((await refresh(cookie)).status).toBe(401);
  });

  it('logout shares the 120/min limit with refresh', async () => {
    const ip = nextIp();
    for (let i = 0; i < 60; i += 1) expect((await refresh('x', ip)).status).toBe(401);
    for (let i = 0; i < 60; i += 1) expect((await logout('x', ip)).status).toBe(204);
    const res = await logout('x', ip);
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect((await refresh('x', ip)).status).toBe(429);
  });
});

describe('POST /me/delete lock', () => {
  it('the 423 is about deleting the account, not about logging in', async () => {
    const e = email('del');
    await register(e);
    const { accessToken } = (await login(e, PASSWORD)).body as { accessToken: string };
    const del = (password: string) =>
      t.http
        .post('/api/v1/me/delete')
        .set('X-Forwarded-For', nextIp())
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ password });
    for (let i = 0; i < 5; i += 1) expect((await del('nope')).status).toBe(403);
    const locked = await del(PASSWORD);
    expect(locked.status).toBe(423);
    expect(locked.body.error.message).toMatch(/delet/i);
  });
});
