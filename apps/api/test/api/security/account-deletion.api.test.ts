/** Account deletion `POST /me/delete` (ARCHITECTURE §10.3–10.4, test-plan API-ME-03, SEC-IDOR-08). */
import { Types } from 'mongoose';

const { ObjectId } = Types;
import {
  FEATURES,
  api,
  ApiContext,
  bearer,
  createLink,
  createUser,
  describeApi,
  expectError,
  login,
  mustCreateLink,
  redirect,
  startApi,
  withCookie,
} from '../harness';

let ctx: ApiContext;

describeApi('Account deletion', () => {
  beforeAll(async () => {
    ctx = await startApi();
  });
  afterAll(async () => {
    await ctx?.close();
  });
  beforeEach(async () => {
    await ctx.reset();
  });

  it('API-ME-03: removes the user everywhere, retires codes, leaves other users alone', async () => {
    const alice = await createUser(ctx);
    const bob = await createUser(ctx);
    const a1 = await mustCreateLink(ctx, alice, { alias: 'alice-promo' });
    const a2 = await mustCreateLink(ctx, alice);
    await ctx.http.delete(api(`/links/${a2.id}`)).set(bearer(alice.accessToken)); // soft-deleted too
    const b1 = await mustCreateLink(ctx, bob, { alias: 'bob-promo' });
    if (FEATURES.redirect) expect((await redirect(ctx, a1.code)).status).toBe(302); // warm the cache
    const aliceId = new ObjectId(alice.id);
    await ctx.db.collection('clicks').insertOne({
      timestamp: new Date(),
      meta: { linkId: new ObjectId(a1.id), userId: aliceId },
      ipHash: 'x',
    });
    await ctx.db.collection('linkDailyStats').insertOne({
      linkId: new ObjectId(a1.id),
      userId: aliceId,
      date: new Date('2026-12-16T17:00:00Z'),
      total: 1,
    });

    const res = await ctx.http
      .post(api('/me/delete'))
      .set(bearer(alice.accessToken))
      .send({ password: alice.password });
    expect(res.status).toBe(204);

    const count = (name: string, filter: object) => ctx.db.collection(name).countDocuments(filter);
    expect(await count('users', { _id: aliceId })).toBe(0);
    expect(await count('links', { userId: aliceId })).toBe(0);
    expect(await count('clicks', { 'meta.userId': aliceId })).toBe(0);
    expect(await count('linkDailyStats', { userId: aliceId })).toBe(0);
    expect(await count('refreshTokens', { userId: aliceId })).toBe(0);
    expect(await count('passwordResets', { userId: aliceId })).toBe(0);
    expect(await count('emailVerifications', { userId: aliceId })).toBe(0);

    // §10.3: codes are kept in retiredCodes without personal data
    const retired = await ctx.db.collection('retiredCodes').find({}).toArray();
    expect(retired.map((r) => r.code).sort()).toEqual([a1.code, a2.code].sort());
    for (const r of retired) {
      expect(Object.keys(r).sort()).toEqual(['_id', 'code', 'retiredAt'].sort());
    }

    // redirect of a deleted account's code is 404 right away (cache dropped)
    if (FEATURES.redirect) expect((await redirect(ctx, a1.code)).status).toBe(404);
    // nobody can take the old codes
    expectError(
      await createLink(ctx, bob, { originalUrl: 'https://x.example', alias: 'alice-promo' }),
      409,
      'ALIAS_TAKEN',
    );
    // tokens of the deleted account are dead
    expect((await ctx.http.get(api('/me')).set(bearer(alice.accessToken))).status).toBe(401);
    expect((await ctx.http.post(api('/auth/refresh')).set(withCookie(alice.refresh))).status).toBe(
      401,
    );
    expect((await login(ctx, alice.email, alice.password)).status).toBe(401);

    // Bob is untouched
    expect(await count('users', { _id: new ObjectId(bob.id) })).toBe(1);
    if (FEATURES.redirect) expect((await redirect(ctx, b1.code)).status).toBe(302);
    expect((await ctx.http.get(api(`/links/${b1.id}`)).set(bearer(bob.accessToken))).status).toBe(
      200,
    );
  });

  it('the email can sign up again after deletion', async () => {
    const alice = await createUser(ctx);
    await ctx.http
      .post(api('/me/delete'))
      .set(bearer(alice.accessToken))
      .send({ password: alice.password });
    await ctx.flushRedis();
    const again = await createUser(ctx, { email: alice.email });
    expect(again.id).not.toBe(alice.id);
  });
});
