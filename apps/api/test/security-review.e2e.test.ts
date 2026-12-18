import { createSocket, Socket } from 'node:dgram';
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AccountDeletionService } from '../src/me/account-deletion.service';
import { User } from '../src/database/schemas';
import { clientNetwork } from '../src/common/client-network';
import { isPublicIp } from '../src/links/url-safety/ip';
import { DnsNotFoundError, SystemDnsResolver } from '../src/links/url-safety/dns-resolver';
import {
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

/** Regression tests for the phase 4 cross-review of auth, me, links and rate-limit. */
const A = '/api/v1/auth';
let t: TestApp;
let n = 0;
const email = (tag: string) => `${tag}-${++n}@review.test`;

beforeAll(async () => {
  t = await startApp();
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await t?.close();
});

const post = (path: string, body: object, ip = nextIp()) =>
  t.http.post(path).set('X-Forwarded-For', ip).send(body);
const authed = (method: 'post' | 'patch' | 'get', path: string, token: string) =>
  t.http[method](path).set('X-Forwarded-For', nextIp()).set('Authorization', `Bearer ${token}`);
const refresh = (cookie: string) =>
  t.http
    .post(`${A}/refresh`)
    .set('X-Forwarded-For', nextIp())
    .set('Cookie', `refresh_token=${cookie}`)
    .send();

describe('rate limits cannot be dodged with IPv6 rotation', () => {
  it('addresses of one /64 share a subject; IPv4-mapped equals IPv4', () => {
    expect(clientNetwork('2001:db8:1:2::1')).toBe(clientNetwork('2001:db8:1:2:ffff::9'));
    expect(clientNetwork('2001:db8:1:2::1')).not.toBe(clientNetwork('2001:db8:1:3::1'));
    expect(clientNetwork('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(clientNetwork('203.0.113.7')).toBe('203.0.113.7');
    expect(clientNetwork('unknown')).toBe('unknown');
  });

  it('the 11th auth request from one /64 is 429', async () => {
    const codes: number[] = [];
    for (let i = 1; i <= 11; i += 1) {
      const body = { email: `v6-${i}@review.test`, password: 'whatever 123' };
      codes.push((await post(`${A}/login`, body, `2001:4860:1:1::${i}`)).status);
    }
    expect(codes).toEqual([...Array(10).fill(401), 429]);
  });

  it('API-VER-06: the 11th resend in a minute from one IP is 429 RATE_LIMITED', async () => {
    const ip = nextIp();
    const codes: number[] = [];
    let last;
    for (let i = 1; i <= 11; i += 1) {
      const body = { email: `resend-${i}@review.test`, captchaToken: CAPTCHA_OK };
      last = await post(`${A}/resend-verification`, body, ip);
      codes.push(last.status);
    }
    expect(codes).toEqual([...Array(10).fill(204), 429]);
    expect(last?.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('login lock', () => {
  it('parallel guesses cannot pass the 5-failure cap', async () => {
    const e = email('parallel');
    await signUp(t, e);
    const ip = nextIp();
    const res = await Promise.all(
      Array.from({ length: 10 }, () => post(`${A}/login`, { email: e, password: 'wrong' }, ip)),
    );
    const codes = res.map((r) => r.status).sort();
    expect(codes).toEqual([...Array(5).fill(401), ...Array(5).fill(423)]);
  });
});

describe('POST /me/delete password guessing', () => {
  it('locks the account check after 5 wrong passwords, whatever the IP', async () => {
    const s = await signUp(t, email('delguess'));
    for (let i = 0; i < 5; i += 1) {
      const r = await authed('post', '/api/v1/me/delete', s.accessToken).send({ password: 'nope' });
      expect(r.status).toBe(403);
    }
    const locked = await authed('post', '/api/v1/me/delete', s.accessToken).send({
      password: PASSWORD,
    });
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    expect(await t.db.m.User.countDocuments({ _id: s.userId })).toBe(1);
  });
});

describe('mail: no timing oracle, no mail bombing', () => {
  it('the answer does not wait for the mail provider', async () => {
    const e = email('slowmail');
    await signUp(t, e, { verify: false });
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const send = jest.spyOn(t.mail, 'send').mockImplementation(() => gate);
    try {
      for (const path of ['forgot-password', 'resend-verification']) {
        const res = await post(`${A}/${path}`, { email: e, captchaToken: CAPTCHA_OK }).timeout(
          3000,
        );
        expect(res.status).toBe(204);
      }
      const dup = await post(`${A}/register`, {
        email: e,
        password: PASSWORD,
        name: 'x',
        captchaToken: CAPTCHA_OK,
      }).timeout(3000);
      expect(dup.status).toBe(201);
      expect(send).toHaveBeenCalledTimes(3);
    } finally {
      release();
    }
  });

  it('one address gets at most 5 reset mails an hour; the last link keeps working', async () => {
    const e = email('bomb');
    await signUp(t, e);
    t.mail.clear();
    for (let i = 0; i < 8; i += 1) {
      const res = await post(`${A}/forgot-password`, { email: e, captchaToken: CAPTCHA_OK });
      expect(res.status).toBe(204);
    }
    expect(t.mail.sent.filter((m) => m.to === e)).toHaveLength(5);
    const token = tokenFromMail(t.mail, e, 'password-reset');
    const res = await post(`${A}/reset-password`, { token, newPassword: 'brand new password' });
    expect(res.status).toBe(204);
  });
});

describe('sessions', () => {
  it('a password reset also ends access tokens issued before it', async () => {
    const e = email('resetjwt');
    const s = await signUp(t, e);
    await new Promise((r) => setTimeout(r, 1100)); // iat has 1 s resolution
    await post(`${A}/forgot-password`, { email: e, captchaToken: CAPTCHA_OK });
    const token = tokenFromMail(t.mail, e, 'password-reset');
    await post(`${A}/reset-password`, { token, newPassword: 'brand new password' });
    expect((await authed('get', '/api/v1/me', s.accessToken)).status).toBe(401);
    const again = await post(`${A}/login`, { email: e, password: 'brand new password' });
    expect((await authed('get', '/api/v1/me', again.body.accessToken)).status).toBe(200);
  });

  it('a request over the grace budget keeps the browser cookie; a dead token clears it', async () => {
    const s = await signUp(t, email('budget'));
    for (let i = 0; i < 3; i += 1) expect((await refresh(s.refresh)).status).toBe(200);
    const over = await refresh(s.refresh);
    expect(over.status).toBe(401);
    expect(setCookieLine(over)).toBeUndefined();
    const dead = await refresh('A'.repeat(43));
    expect(dead.status).toBe(401);
    expect(setCookieLine(dead)).toMatch(/refresh_token=;/);
  });

  it('a database error during refresh does not sign the browser out', async () => {
    const s = await signUp(t, email('dberr'));
    const users = t.app.get<Model<User>>(getModelToken(User.name));
    jest.spyOn(users, 'exists').mockImplementationOnce(() => {
      throw new Error('mongo down');
    });
    const res = await refresh(s.refresh);
    expect(res.status).toBe(500);
    expect(setCookieLine(res)).toBeUndefined();
    expect(refreshCookie(await refresh(s.refresh))).toBeTruthy(); // grace window
  });
});

describe('links', () => {
  it.each([
    ['post', { originalUrl: null }],
    ['post', { originalUrl: 'https://example.com/', alias: null }],
    ['post', { originalUrl: 'https://example.com/', title: null }],
    ['patch', { originalUrl: null }],
    ['patch', { title: null }],
    ['patch', { isActive: null }],
  ] as const)('%s %j is 400, not stored and not a 500', async (method, body) => {
    const s = await signUp(t, email('null'));
    const link = await authed('post', '/api/v1/links', s.accessToken).send({
      originalUrl: 'https://example.com/a',
    });
    const path = method === 'post' ? '/api/v1/links' : `/api/v1/links/${link.body.link.id}`;
    const res = await authed(method, path, s.accessToken).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('an array body is 400', async () => {
    const s = await signUp(t, email('array'));
    const res = await authed('post', '/api/v1/links', s.accessToken).send([
      { originalUrl: 'https://example.com/', userId: 'x' },
    ]);
    expect(res.status).toBe(400);
  });

  it('a link blocked while its PATCH is being checked stays blocked', async () => {
    const s = await signUp(t, email('toctou'));
    const created = await authed('post', '/api/v1/links', s.accessToken).send({
      originalUrl: 'https://example.com/a',
    });
    const { id } = created.body.link;
    jest.spyOn(t.safeBrowsing, 'check').mockImplementationOnce(async () => {
      await t.db.m.Link.updateOne({ _id: id, userId: s.userId }, { $set: { status: 'blocked' } });
      return 'safe';
    });
    const res = await authed('patch', `/api/v1/links/${id}`, s.accessToken).send({
      originalUrl: 'https://example.com/b',
    });
    expect(res.status).toBe(200);
    expect(res.body.link.status).toBe('blocked');
    expect(res.body.link.originalUrl).toBe('https://example.com/b');
  });

  it('a link created while the account is being deleted does not outlive it', async () => {
    const s = await signUp(t, email('orphan'));
    jest.spyOn(t.safeBrowsing, 'check').mockImplementationOnce(async () => {
      await t.app.get(AccountDeletionService).deleteAccount(s.userId);
      return 'safe';
    });
    const res = await authed('post', '/api/v1/links', s.accessToken).send({
      originalUrl: 'https://example.com/ghost',
      alias: 'ghost-link',
    });
    expect(res.status).toBe(401);
    expect(await t.db.m.Link.countDocuments({ userId: s.userId })).toBe(0);
    expect((await t.http.get('/api/v1/r/ghost-link')).status).toBe(404);
  });
});

describe('SSRF: addresses', () => {
  it.each(['::127.0.0.1', '::7f00:1', '::a00:1', '4000::1', 'fec0::1', '64:ff9b:1::a00:1'])(
    '%s is not public',
    (ip) => expect(isPublicIp(ip)).toBe(false),
  );
  it.each(['2606:4700:4700::1111', '93.184.216.34', '::ffff:93.184.216.34'])('%s is public', (ip) =>
    expect(isPublicIp(ip)).toBe(true),
  );
});

describe('SystemDnsResolver', () => {
  let server: Socket;
  let target: string;
  let answer: 'silent' | 'nxdomain' | 'v6-only' = 'silent';

  beforeAll(async () => {
    // Minimal DNS server: copies the question back, with an optional AAAA record.
    server = createSocket('udp4');
    server.on('message', (q, from) => {
      if (answer === 'silent') return;
      let end = 12;
      while (q[end]) end += (q[end] ?? 0) + 1;
      const question = q.subarray(12, end + 5);
      const isAaaa = q.readUInt16BE(end + 1) === 28;
      const head = Buffer.alloc(12);
      q.copy(head, 0, 0, 2);
      head.writeUInt16BE(answer === 'nxdomain' ? 0x8183 : 0x8180, 2);
      head.writeUInt16BE(1, 4);
      const parts = [head, question];
      if (answer === 'v6-only' && isAaaa) {
        head.writeUInt16BE(1, 6);
        // name pointer, AAAA, IN, ttl 60, length 16, fd00::1
        parts.push(Buffer.from('c00c001c00010000003c0010', 'hex'));
        parts.push(Buffer.from('fd000000000000000000000000000001', 'hex'));
      }
      server.send(Buffer.concat(parts), from.port, from.address);
    });
    await new Promise<void>((r) => server.bind(0, '127.0.0.1', r));
    target = `127.0.0.1:${server.address().port}`;
  });
  afterAll(() => server.close());

  class LocalResolver extends SystemDnsResolver {
    protected override servers(): string[] {
      return [target];
    }
  }

  it('returns the AAAA address when there is no A record, so a private one is refused', async () => {
    answer = 'v6-only';
    expect(await new LocalResolver().resolve('v6.test.example')).toEqual(['fd00::1']);
  });

  it('NXDOMAIN is DnsNotFoundError', async () => {
    answer = 'nxdomain';
    await expect(new LocalResolver().resolve('no.test.example')).rejects.toThrow(DnsNotFoundError);
  });

  it('a name server that never answers fails within the timeout', async () => {
    answer = 'silent';
    const start = Date.now();
    const err = await new LocalResolver().resolve('slow.test.example').catch((e: unknown) => e);
    // Not `toBeInstanceOf(Error)`: Node creates this error outside Jest's realm.
    expect((err as NodeJS.ErrnoException).code).toMatch(/^(ETIMEOUT|ECANCELLED)$/);
    expect(err).not.toBeInstanceOf(DnsNotFoundError);
    expect(Date.now() - start).toBeLessThan(4000);
  });
});
