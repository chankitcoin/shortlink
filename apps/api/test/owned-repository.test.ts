import { Types } from 'mongoose';
import { startTestDb, TestDb } from './helpers';
import { LinksRepository } from '../src/database/repositories/links.repository';
import { ClicksRepository } from '../src/database/repositories/clicks.repository';
import { LinkDailyStatsRepository } from '../src/database/repositories/link-daily-stats.repository';
import { OwnershipViolationError } from '../src/database/owned.repository';
import { MissingOwnerScopeError, systemScope } from '../src/database/owner-scope.plugin';
import { Link } from '../src/database/schemas';
import { trusted } from '../src/database/mongoose.config';

type LinkWithId = Link & { _id: Types.ObjectId };

let db: TestDb;
let links: LinksRepository;
let clicks: ClicksRepository;
let stats: LinkDailyStatsRepository;
const alice = new Types.ObjectId();
const bob = new Types.ObjectId();
let aliceLink: LinkWithId;
let bobLink: LinkWithId;

beforeAll(async () => {
  db = await startTestDb();
  links = new LinksRepository(db.m.Link);
  clicks = new ClicksRepository(db.m.Click);
  stats = new LinkDailyStatsRepository(db.m.LinkDailyStat);
});
afterAll(async () => {
  await db.stop();
});
beforeEach(async () => {
  await systemScope(db.m.Link.deleteMany({}));
  await systemScope(db.m.Click.deleteMany({}));
  await systemScope(db.m.LinkDailyStat.deleteMany({}));
  aliceLink = (await links.create(alice, {
    code: 'alice-1',
    originalUrl: 'https://a.example',
    title: 'Alice news',
  })) as LinkWithId;
  bobLink = (await links.create(String(bob), {
    code: 'bob-1',
    originalUrl: 'https://b.example',
    title: 'Bob news',
  })) as LinkWithId;
});

describe('OwnedRepository: no cross-user access (IDOR)', () => {
  it("find/count return only the caller's documents", async () => {
    expect((await links.find(alice)).map((l) => l.code)).toEqual(['alice-1']);
    expect(await links.count(bob)).toBe(1);
  });

  it("findById of another user's document returns null", async () => {
    expect(await links.findById(alice, bobLink._id)).toBeNull();
    expect(await links.findById(alice, String(bobLink._id))).toBeNull();
    expect((await links.findById(bob, bobLink._id))?.code).toBe('bob-1');
  });

  it("updateById of another user's document changes nothing", async () => {
    expect(
      await links.updateById(alice, bobLink._id, { originalUrl: 'https://evil.example' }),
    ).toBeNull();
    const fresh = await links.findById(bob, bobLink._id);
    expect(fresh?.originalUrl).toBe('https://b.example');
  });

  it("deleteById of another user's document changes nothing", async () => {
    expect(await links.deleteById(alice, bobLink._id)).toBe(false);
    expect(await links.findById(bob, bobLink._id)).not.toBeNull();
  });

  it('text search stays inside the owner', async () => {
    const res = await links.list(alice, { q: 'news', page: 1, limit: 20 });
    expect(res.items.map((l) => l.code)).toEqual(['alice-1']);
    expect(res.total).toBe(1);
  });

  it('aggregate is always scoped to the owner', async () => {
    const now = new Date();
    await db.m.Click.insertMany([
      { timestamp: now, meta: { linkId: aliceLink._id, userId: alice }, country: 'TH' },
      { timestamp: now, meta: { linkId: bobLink._id, userId: bob }, country: 'US' },
      { timestamp: now, meta: { linkId: bobLink._id, userId: bob }, country: 'US' },
    ]);
    const res = await clicks.aggregate<{ _id: string; n: number }>(alice, [
      { $group: { _id: '$country', n: { $sum: 1 } } },
    ]);
    expect(res).toEqual([{ _id: 'TH', n: 1 }]);
    expect(await clicks.count(bob)).toBe(2);
  });

  it('linkDailyStats are scoped too', async () => {
    const date = new Date('2026-12-16T17:00:00Z');
    await stats.create(alice, { linkId: aliceLink._id, date, total: 3 });
    await stats.create(bob, { linkId: bobLink._id, date, total: 7 });
    expect((await stats.find(alice)).map((s) => s.total)).toEqual([3]);
  });
});

describe('OwnedRepository: the owner cannot be overridden', () => {
  it('rejects a filter that sets userId', () => {
    expect(() => links.find(alice, { userId: bob })).toThrow(OwnershipViolationError);
    expect(() => clicks.find(alice, { 'meta.userId': bob })).toThrow(OwnershipViolationError);
    expect(() => clicks.find(alice, { meta: { userId: bob } })).toThrow(OwnershipViolationError);
    expect(() => clicks.find(alice, { 'meta.userId.x': 1 })).toThrow(OwnershipViolationError);
  });

  it('allows a sibling of the owner path (meta.linkId) and still scopes to the caller', async () => {
    const linkId = new Types.ObjectId();
    await db.m.Click.insertMany([
      { timestamp: new Date(), meta: { linkId, userId: alice } },
      { timestamp: new Date(), meta: { linkId, userId: bob } },
    ]);
    const rows = await clicks.find(alice, { 'meta.linkId': linkId });
    expect(rows).toHaveLength(1);
    expect(String(rows[0]!.meta.userId)).toBe(String(alice));
  });

  it('create ignores a userId in the payload', async () => {
    const created = await links.create(alice, {
      code: 'sneaky',
      originalUrl: 'https://x.example',
      userId: bob,
    } as Partial<Link>);
    expect(String(created.userId)).toBe(String(alice));
  });

  it('update ignores userId/_id and rejects operators or dotted keys', async () => {
    const updated = await links.updateById(alice, aliceLink._id, {
      userId: bob,
      title: 'renamed',
    } as Partial<Link>);
    expect(String(updated?.userId)).toBe(String(alice));
    expect(updated?.title).toBe('renamed');
    await expect(
      links.updateById(alice, aliceLink._id, { $set: { userId: bob } } as unknown as Partial<Link>),
    ).rejects.toThrow(OwnershipViolationError);
    await expect(
      links.updateById(alice, aliceLink._id, { 'meta.x': 1 } as unknown as Partial<Link>),
    ).rejects.toThrow(OwnershipViolationError);
  });

  it('rejects an invalid userId', () => {
    expect(() => links.find('not-an-id')).toThrow(OwnershipViolationError);
    expect(() => links.find({ $ne: null } as unknown as string)).toThrow(OwnershipViolationError);
  });

  it('a malformed id is simply "not found"', async () => {
    expect(await links.findById(alice, { $ne: null })).toBeNull();
    expect(await links.updateById(alice, 'zzz', { title: 'x' })).toBeNull();
    expect(await links.deleteById(alice, ['a'])).toBe(false);
  });
});

describe('NoSQL injection hardening (sanitizeFilter + strictQuery)', () => {
  it('operator objects from client input never act as operators', async () => {
    // e.g. GET /links?status[$ne]=x parsed into an object: wrapped in $eq, then fails the cast
    await expect(links.find(alice, { status: { $ne: 'nope' } })).rejects.toThrow(
      /Cast to string failed/,
    );
    await expect(links.find(alice, { title: { $regex: '.*' } })).rejects.toThrow(
      /Cast to string failed/,
    );
  });

  it('top-level operators like $where are refused', async () => {
    await expect(
      Promise.resolve().then(() => links.find(alice, { $where: 'true' })),
    ).rejects.toThrow();
  });

  it('unknown paths are stripped but the owner scope remains', async () => {
    const res = await links.find(alice, { notInSchema: 'x' });
    expect(res.map((l) => l.code)).toEqual(['alice-1']);
  });
});

describe('owner-scope guard on the models (defense in depth)', () => {
  it('blocks raw queries without an owner filter', async () => {
    await expect(db.m.Link.find({}).exec()).rejects.toThrow(MissingOwnerScopeError);
    await expect(db.m.Link.findById(bobLink._id).exec()).rejects.toThrow(MissingOwnerScopeError);
    await expect(db.m.Click.countDocuments({}).exec()).rejects.toThrow(MissingOwnerScopeError);
    await expect(db.m.LinkDailyStat.deleteMany({}).exec()).rejects.toThrow(MissingOwnerScopeError);
    await expect(db.m.Link.aggregate([{ $match: {} }]).exec()).rejects.toThrow(
      MissingOwnerScopeError,
    );
  });

  it('allows explicit systemScope for redirect/worker code', async () => {
    expect(await systemScope(db.m.Link.countDocuments({})).exec()).toBe(2);
  });
});

describe('soft delete (ARCHITECTURE §9.4)', () => {
  it('hides the link from the owner and redirect, keeps the code taken', async () => {
    expect(await links.deleteById(alice, aliceLink._id)).toBe(true);
    expect(await links.findById(alice, aliceLink._id)).toBeNull();
    expect(await links.count(alice)).toBe(0);
    expect(await links.findForRedirect('ALICE-1')).toBeNull();
    expect(await links.codeExists('alice-1')).toBe(true);
    await expect(
      links.create(bob, { code: 'alice-1', originalUrl: 'https://c.example' }),
    ).rejects.toThrow(/E11000/);
    expect(await links.deleteById(alice, aliceLink._id)).toBe(false); // second delete is a no-op
  });

  it('redirect lookup is case-insensitive', async () => {
    expect((await links.findForRedirect('BoB-1'))?.originalUrl).toBe('https://b.example');
  });

  it('purgeAllForUser removes everything of that user only', async () => {
    await links.deleteById(alice, aliceLink._id);
    expect(await links.purgeAllForUser(alice)).toBe(1);
    expect(await links.count(bob)).toBe(1);
  });
});

// From บอส's review probe of the scope() change (meta.linkId allowed, meta.userId never).
describe('sibling paths cannot widen the owner scope', () => {
  it("operators and odd keys never return another user's clicks", async () => {
    const linkId = new Types.ObjectId();
    await db.m.Click.insertMany([
      { timestamp: new Date(), meta: { linkId, userId: alice } },
      { timestamp: new Date(), meta: { linkId, userId: bob } },
    ]);
    const tries: Record<string, unknown>[] = [
      { $or: [{ 'meta.userId': bob }, { 'meta.linkId': linkId }] },
      { $nor: [{ 'meta.userId': alice }] },
      { 'meta.linkId': linkId, $expr: { $eq: ['$meta.userId', bob] } },
      { 'meta.linkId': trusted({ $exists: true }) },
      { 'meta.linkId': { $ne: null } },
    ];
    for (const f of tries) {
      let rows: { meta: { userId: unknown } }[] = [];
      try {
        rows = (await clicks.find(alice, f)) as never;
      } catch {
        continue;
      }
      for (const r of rows) expect(String(r.meta.userId)).toBe(String(alice));
    }
    for (const bad of [{ meta: { linkId } }, { 'meta.userId': bob }, { 'meta.userId.str': 'x' }]) {
      expect(() => clicks.find(alice, bad)).toThrow(OwnershipViolationError);
      expect(() => clicks.count(alice, bad)).toThrow(OwnershipViolationError);
      expect(() => clicks.aggregate(alice, [], bad)).toThrow(OwnershipViolationError);
    }
    const agg = await clicks.aggregate<{ meta: { userId: unknown } }>(alice, [], {
      'meta.linkId': linkId,
    });
    expect(agg).toHaveLength(1);
    expect(String(agg[0]!.meta.userId)).toBe(String(alice));
  });
});
