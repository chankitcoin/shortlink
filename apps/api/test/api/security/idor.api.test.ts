/**
 * IDOR across users on every owned endpoint (test-plan §3.1).
 * Alice attacks Bob's resources. Expected: 404 NOT_FOUND (no existence leak) and Bob's data unchanged.
 * A positive control (Bob himself) proves each route exists, so a missing route cannot pass as "secure".
 */
import { Types } from 'mongoose';

const { ObjectId } = Types;
import {
  FEATURES,
  api,
  ApiContext,
  bearer,
  createUser,
  describeApi,
  expectError,
  mustCreateLink,
  PHASE,
  redirect,
  startApi,
  TestUser,
} from '../harness';

let ctx: ApiContext;
let alice: TestUser;
let bob: TestUser;
let bobLink: { id: string; code: string };

type Method = 'get' | 'patch' | 'delete' | 'post';
interface Case {
  id: string;
  method: Method;
  path: (id: string) => string;
  body?: object;
  ownerStatus: number;
  phase: number;
}

/** Every route with an :id. The route-coverage test below fails when a new one is not listed here. */
const CASES: Case[] = [
  { id: 'SEC-IDOR-01', method: 'get', path: (id) => `/links/${id}`, ownerStatus: 200, phase: 2 },
  {
    id: 'SEC-IDOR-02',
    method: 'patch',
    path: (id) => `/links/${id}`,
    body: { originalUrl: 'https://attacker.example/', title: 'pwned', isActive: false },
    ownerStatus: 200,
    phase: 2,
  },
  {
    id: 'SEC-IDOR-04',
    method: 'get',
    path: (id) => `/links/${id}/qr?format=svg`,
    ownerStatus: 200,
    phase: 3,
  },
  {
    id: 'SEC-IDOR-05',
    method: 'get',
    path: (id) => `/links/${id}/stats?from=2026-12-01&to=2026-12-07`,
    ownerStatus: 200,
    phase: 3,
  },
  // DELETE last: the positive control deletes the link
  { id: 'SEC-IDOR-03', method: 'delete', path: (id) => `/links/${id}`, ownerStatus: 204, phase: 2 },
];

describeApi('IDOR: user A cannot touch user B data', () => {
  beforeAll(async () => {
    ctx = await startApi();
  });
  afterAll(async () => {
    await ctx?.close();
  });
  beforeEach(async () => {
    await ctx.reset();
    alice = await createUser(ctx);
    bob = await createUser(ctx);
    bobLink = await mustCreateLink(ctx, bob, {
      originalUrl: 'https://bob.example/',
      title: 'Bob secret',
      alias: 'bob-secret',
    });
    await mustCreateLink(ctx, alice, { title: 'Alice link' });
  });

  const call = (c: Case, user: TestUser, id: string) => {
    const req = ctx.http[c.method](api(c.path(id))).set(bearer(user.accessToken));
    return c.body ? req.send(c.body) : req;
  };

  for (const c of CASES) {
    const run = c.phase <= PHASE ? it : it.skip;
    run(`${c.id}: ${c.method.toUpperCase()} ${c.path(':id')} -> 404 for another user`, async () => {
      const before = await ctx.db.collection('links').findOne({ _id: new ObjectId(bobLink.id) });
      expectError(await call(c, alice, bobLink.id), 404, 'NOT_FOUND');
      const after = await ctx.db.collection('links').findOne({ _id: new ObjectId(bobLink.id) });
      expect(after).toEqual(before);
      // the redirect cache of Bob's link still points to Bob's target
      if (FEATURES.redirect)
        expect((await redirect(ctx, bobLink.code)).headers.location).toBe('https://bob.example/');
      // positive control: the owner can use the same route
      expect((await call(c, bob, bobLink.id)).status).toBe(c.ownerStatus);
    });
  }

  it('SEC-IDOR-06: list, search, filter and sort never include another user', async () => {
    for (const q of ['', '?q=secret', '?q=bob', '?status=ok', '?sort=-clickCount', '?limit=100']) {
      const res = await ctx.http.get(api(`/links${q}`)).set(bearer(alice.accessToken));
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toMatch(/bob-secret|Bob secret|bob\.example/);
    }
  });

  (PHASE >= 3 ? it : it.skip)(
    'SEC-IDOR-07: stats overview counts only own links and clicks',
    async () => {
      const res = await ctx.http
        .get(api('/stats/overview?from=2026-12-01&to=2026-12-07'))
        .set(bearer(alice.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.totalLinks).toBe(1);
      expect(JSON.stringify(res.body.topLinks)).not.toMatch(/bob-secret/);
    },
  );

  it('SEC-IDOR-09: a userId in body or query is refused and has no effect', async () => {
    const create = await ctx.http
      .post(api('/links'))
      .set(bearer(alice.accessToken))
      .send({ originalUrl: 'https://x.example', userId: bob.id });
    expectError(create, 400, 'VALIDATION_ERROR');
    const list = await ctx.http.get(api(`/links?userId=${bob.id}`)).set(bearer(alice.accessToken));
    expect([200, 400]).toContain(list.status);
    expect(JSON.stringify(list.body)).not.toMatch(/bob-secret/);
    const patch = await ctx.http
      .patch(api(`/links/${bobLink.id}`))
      .set(bearer(alice.accessToken))
      .send({ userId: alice.id });
    expect([400, 404]).toContain(patch.status);
    const raw = await ctx.db.collection('links').findOne({ _id: new ObjectId(bobLink.id) });
    expect(String(raw?.userId)).toBe(bob.id);
  });

  it('SEC-IDOR-11: every :id route of the app is covered by the IDOR table', () => {
    const server = ctx.app.getHttpAdapter().getInstance() as {
      router?: { stack: unknown[] };
      _router?: { stack: unknown[] };
    };
    const stack = (server.router ?? server._router)?.stack as
      { route?: { path: string; methods: Record<string, boolean> } }[] | undefined;
    if (!stack) throw new Error('cannot read the Express router; update this test for the adapter');
    const routes = stack
      .filter((l) => l.route && /:id\b/.test(l.route.path))
      .flatMap((l) =>
        Object.keys(l.route!.methods).map((m) => `${m.toUpperCase()} ${l.route!.path}`),
      );
    const covered = CASES.map(
      (c) => `${c.method.toUpperCase()} /api/v1${c.path(':id').split('?')[0]}`,
    );
    const missing = routes.filter((r) => !covered.includes(r));
    expect(missing).toEqual([]);
  });
});
