/** Open redirect / SSRF checks on link creation and update (test-plan §3.3, ARCHITECTURE §6). */
import {
  api,
  ApiContext,
  bearer,
  createLink,
  createUser,
  describeApi,
  expectError,
  mustCreateLink,
  startApi,
  TestUser,
} from '../harness';

let ctx: ApiContext;
let alice: TestUser;

const PRIVATE_LITERALS = [
  // SEC-SSRF-01 loopback / unspecified
  'http://127.0.0.1/',
  'http://localhost/',
  'http://LOCALHOST./',
  'http://sub.localhost/',
  'http://[::1]/',
  'http://0.0.0.0/',
  // SEC-SSRF-02 private ranges
  'http://10.1.2.3/',
  'http://172.16.0.1/',
  'http://172.31.255.255/',
  'http://192.168.0.1/',
  'http://100.64.0.1/',
  // SEC-SSRF-03 link-local, metadata, ULA
  'http://169.254.169.254/latest/meta-data/',
  'http://[fe80::1]/',
  'http://[fd00::1]/',
  // SEC-SSRF-04 odd encodings of 127.0.0.1
  'http://2130706433/',
  'http://0x7f000001/',
  'http://0177.0.0.1/',
  'http://127.1/',
  'http://[::ffff:127.0.0.1]/',
  'http://[::ffff:7f00:1]/',
];

describeApi('SSRF / open redirect', () => {
  beforeAll(async () => {
    ctx = await startApi();
  });
  afterAll(async () => {
    await ctx?.close();
  });
  beforeEach(async () => {
    await ctx.reset();
    alice = await createUser(ctx);
  });

  it.each(PRIVATE_LITERALS)(
    'SEC-SSRF-01..04: %s -> 400 URL_PRIVATE_NETWORK',
    async (originalUrl) => {
      await ctx.flushRedis();
      const res = await createLink(ctx, alice, { originalUrl });
      expect(res.status).toBe(400);
      // 0x/octal/decimal hosts may already fail URL parsing; either way it must not be created
      expect(['URL_PRIVATE_NETWORK', 'URL_INVALID']).toContain(res.body.error.code);
    },
  );

  it.each([
    'http://internal.test/',
    'http://loopback.test/',
    'http://metadata.test/',
    'http://mixed.test/',
    'http://v6local.test/',
  ])('SEC-SSRF-05: %s resolves to a private IP -> 400 URL_PRIVATE_NETWORK', async (originalUrl) => {
    expectError(await createLink(ctx, alice, { originalUrl }), 400, 'URL_PRIVATE_NETWORK');
  });

  it('SEC-SSRF-06: userinfo tricks are judged by the real host', async () => {
    expectError(
      await createLink(ctx, alice, { originalUrl: 'https://short.macdev.online@127.0.0.1/' }),
      400,
      'URL_PRIVATE_NETWORK',
    );
    // real host is evil.example (public): allowed, but must not be treated as our own domain
    const res = await createLink(ctx, alice, {
      originalUrl: 'https://short.macdev.online@evil.example/',
    });
    expect([201, 400]).toContain(res.status);
    if (res.status === 400) expect(res.body.error.code).not.toBe('URL_SELF_REFERENCE');
  });

  it('SEC-SSRF-07: blocklist cannot be dodged with case, trailing dot or punycode', async () => {
    await ctx.db.collection('blockedDomains').insertMany([
      { domain: 'bad.test', reason: 't', createdAt: new Date() },
      { domain: 'xn--bcher-kva.test', reason: 't', createdAt: new Date() },
    ]);
    for (const originalUrl of [
      'https://BAD.TEST/',
      'https://bad.test./',
      'https://deep.sub.bad.test/',
      'https://bücher.test/',
    ]) {
      await ctx.flushRedis();
      expectError(await createLink(ctx, alice, { originalUrl }), 400, 'URL_UNSAFE');
    }
  });

  it('SEC-SSRF-08: shortening our own short links is refused', async () => {
    const l = await mustCreateLink(ctx, alice);
    expectError(
      await createLink(ctx, alice, { originalUrl: l.shortUrl }),
      400,
      'URL_SELF_REFERENCE',
    );
  });

  it('SEC-SSRF: the same checks apply on PATCH', async () => {
    const l = await mustCreateLink(ctx, alice);
    const patch = (originalUrl: string) =>
      ctx.http
        .patch(api(`/links/${l.id}`))
        .set(bearer(alice.accessToken))
        .send({ originalUrl });
    expectError(await patch('http://169.254.169.254/'), 400, 'URL_PRIVATE_NETWORK');
    expectError(await patch('http://internal.test/'), 400, 'URL_PRIVATE_NETWORK');
    expectError(await patch('https://short.macdev.online/x'), 400, 'URL_SELF_REFERENCE');
  });

  it('public hosts and ports are fine', async () => {
    for (const originalUrl of [
      'https://example.com:8443/x',
      'http://93.184.216.34/',
      'https://[2606:4700::1]/',
    ]) {
      await ctx.flushRedis();
      expect((await createLink(ctx, alice, { originalUrl })).status).toBe(201);
    }
  });
});
