/** NoSQL injection through the HTTP layer (test-plan §3.2). The repository layer is covered in owned-repository.test.ts. */
import {
  api,
  ApiContext,
  bearer,
  createUser,
  describeApi,
  expectError,
  expectNoLeak,
  mustCreateLink,
  startApi,
  TestUser,
} from '../harness';

let ctx: ApiContext;
let alice: TestUser;

describeApi('NoSQL injection', () => {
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

  it.each([
    [{ email: { $ne: null }, password: { $ne: null } }],
    [{ email: { $regex: '.*' }, password: 'x' }],
    [{ email: { $gt: '' }, password: { $gt: '' } }],
    [{ email: ['a@example.test'], password: 'x' }],
  ])('SEC-NOSQL-01/02: login body %j -> 400, no token', async (body) => {
    const res = await ctx.http.post(api('/auth/login')).send(body);
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.accessToken).toBeUndefined();
  });

  it.each([
    '/links?q[$ne]=x',
    '/links?q[$regex]=.*',
    '/links?status[$in][]=blocked',
    '/links?status[$ne]=ok',
    '/links?sort[$where]=1',
    '/links?page[$gt]=0',
  ])('SEC-NOSQL-03: GET %s -> 400 VALIDATION_ERROR', async (path) => {
    await mustCreateLink(ctx, alice);
    expectError(
      await ctx.http.get(api(path)).set(bearer(alice.accessToken)),
      400,
      'VALIDATION_ERROR',
    );
  });

  it.each(['/auth/verify-email', '/auth/reset-password'])(
    'SEC-NOSQL-04: %s with an operator token -> 400',
    async (path) => {
      const res = await ctx.http
        .post(api(path))
        .send({ token: { $gt: '' }, newPassword: 'brand-new-pass-1' });
      expectError(res, 400, 'VALIDATION_ERROR');
    },
  );

  it('SEC-NOSQL-04: refresh cookie that looks like JSON is just an invalid token', async () => {
    const res = await ctx.http
      .post(api('/auth/refresh'))
      .set('Cookie', 'refresh_token=j%3A%7B%22%24ne%22%3Anull%7D');
    expectError(res, 401, 'UNAUTHORIZED');
  });

  it('SEC-NOSQL-05: :id that is an operator -> 400/404', async () => {
    for (const id of ['%7B%22%24ne%22%3Anull%7D', '[$ne]=1', 'null']) {
      const res = await ctx.http.get(api(`/links/${id}`)).set(bearer(alice.accessToken));
      expect([400, 404]).toContain(res.status);
      expectNoLeak(res);
    }
  });

  it('SEC-NOSQL-06: catastrophic regex in q answers fast', async () => {
    await mustCreateLink(ctx, alice, { title: 'a'.repeat(100) });
    const started = Date.now();
    const res = await ctx.http
      .get(api(`/links?q=${encodeURIComponent('(a+)+$')}`))
      .set(bearer(alice.accessToken));
    expect([200, 400]).toContain(res.status);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('create body with operators or nested objects -> 400', async () => {
    for (const body of [
      { originalUrl: { $gt: '' } },
      { originalUrl: 'https://x.example', title: { $set: { userId: 'x' } } },
      { originalUrl: 'https://x.example', alias: ['a', 'b'] },
    ]) {
      expectError(
        await ctx.http.post(api('/links')).set(bearer(alice.accessToken)).send(body),
        400,
        'VALIDATION_ERROR',
      );
    }
  });
});
