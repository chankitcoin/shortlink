/**
 * Redis outage (ARCHITECTURE §9.8): redirect fails open, auth and link creation fail closed.
 * Uses its own redis-memory-server so stopping it does not affect other suites (also in CI).
 */
import {
  FEATURES,
  itIf,
  api,
  ApiContext,
  CAPTCHA_OK,
  createLink,
  createUser,
  describeApi,
  expectError,
  login,
  mustCreateLink,
  redirect,
  startApi,
  TestUser,
  uniqueEmail,
} from '../harness';

let ctx: ApiContext;
let alice: TestUser;
let link: { code: string };

describeApi('Redis down', () => {
  beforeAll(async () => {
    ctx = await startApi({ ownRedis: true, dbName: 'shortlink_test_redis_down' });
    alice = await createUser(ctx);
    link = await mustCreateLink(ctx, alice, { originalUrl: 'https://still-works.example/' });
    await ctx.infra.stopRedis();
  }, 120_000);
  afterAll(async () => {
    await ctx?.close();
  });

  itIf(FEATURES.redirect)('API-R-09: redirect still answers 302 from Mongo, no 500', async () => {
    const res = await redirect(ctx, link.code).timeout(8000);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://still-works.example/');
  });

  itIf(FEATURES.redirect)(
    'API-R-09: redirect rate limit is skipped, not turned into errors',
    async () => {
      for (let i = 0; i < 20; i++) {
        expect((await redirect(ctx, link.code).timeout(8000)).status).toBe(302);
      }
    },
  );

  it('API-LNK-17 / SEC-RL-05: link creation -> 503 SERVICE_UNAVAILABLE, nothing stored', async () => {
    const before = await ctx.db.collection('links').countDocuments({});
    const res = await createLink(ctx, alice, { originalUrl: 'https://new.example/' });
    expectError(res, 503, 'SERVICE_UNAVAILABLE');
    expect(await ctx.db.collection('links').countDocuments({})).toBe(before);
  });

  it('SEC-RL-05: auth endpoints fail closed with 503', async () => {
    expectError(await login(ctx, alice.email), 503, 'SERVICE_UNAVAILABLE');
    const reg = await ctx.http
      .post(api('/auth/register'))
      .send({
        email: uniqueEmail(),
        password: 'correct-horse-9',
        name: 'x',
        captchaToken: CAPTCHA_OK,
      })
      .timeout(8000);
    expectError(reg, 503, 'SERVICE_UNAVAILABLE');
  });

  itIf(FEATURES.health)(
    'API-H-02: /health answers 200 with status=degraded, redis=down',
    async () => {
      const res = await ctx.http.get(api('/health')).timeout(8000);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'degraded', mongo: 'up', redis: 'down' });
    },
  );
});
