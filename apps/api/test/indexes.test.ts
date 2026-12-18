import { Types } from 'mongoose';
import { startTestDb, TestDb } from './helpers';

let db: TestDb;
beforeAll(async () => {
  db = await startTestDb();
});
afterAll(async () => {
  await db.stop();
});

const DUP = /E11000/;
type Idx = {
  key: Record<string, unknown>;
  unique?: boolean;
  expireAfterSeconds?: number;
  name: string;
};
const indexes = (name: string) => db.conn.db!.collection(name).indexes() as Promise<Idx[]>;
const findIndex = (list: Idx[], key: Record<string, unknown>) =>
  list.find((i) => JSON.stringify(i.key) === JSON.stringify(key));

describe('unique indexes', () => {
  it('users.email is unique and case-insensitive (stored lower-case)', async () => {
    await db.m.User.create({ email: 'Dup@Example.com', name: 'A', passwordHash: 'x' });
    await expect(
      db.m.User.create({ email: 'dup@example.com', name: 'B', passwordHash: 'x' }),
    ).rejects.toThrow(DUP);
  });

  it('links.code is unique, case-insensitive, and stays taken after soft delete', async () => {
    const userId = new Types.ObjectId();
    await db.m.Link.create({
      userId,
      code: 'Promo-1',
      originalUrl: 'https://a.example',
      deletedAt: new Date(),
    });
    const stored = await db.m.Link.findOne({ code: 'promo-1', userId }).lean();
    expect(stored?.code).toBe('promo-1');
    await expect(
      db.m.Link.create({
        userId: new Types.ObjectId(),
        code: 'PROMO-1',
        originalUrl: 'https://b.example',
      }),
    ).rejects.toThrow(DUP);
  });

  it('links.code rejects reserved words and bad formats', async () => {
    const userId = new Types.ObjectId();
    for (const code of ['admin', 'API', '-abc', 'abc_', 'ab', 'a'.repeat(33), 'sign in']) {
      await expect(
        db.m.Link.create({ userId, code, originalUrl: 'https://a.example' }),
      ).rejects.toThrow(/validation/i);
    }
  });

  it('links.originalUrl accepts only http/https', async () => {
    const userId = new Types.ObjectId();
    await expect(
      db.m.Link.create({ userId, code: 'js-link', originalUrl: 'javascript:alert(1)' }),
    ).rejects.toThrow(/validation/i);
  });

  it('linkDailyStats {linkId, date} is unique', async () => {
    const doc = {
      linkId: new Types.ObjectId(),
      userId: new Types.ObjectId(),
      date: new Date('2026-12-16T17:00:00Z'),
      total: 1,
    };
    await db.m.LinkDailyStat.create(doc);
    await expect(db.m.LinkDailyStat.create(doc)).rejects.toThrow(DUP);
  });

  it('blockedDomains.domain is unique (lower-case)', async () => {
    await db.m.BlockedDomain.create({ domain: 'Evil.Example' });
    await expect(db.m.BlockedDomain.create({ domain: 'evil.example' })).rejects.toThrow(DUP);
  });

  it('token hashes are unique', async () => {
    const userId = new Types.ObjectId();
    const exp = new Date(Date.now() + 60_000);
    await db.m.RefreshToken.create({
      userId,
      tokenHash: 'h1',
      familyId: new Types.ObjectId(),
      expiresAt: exp,
    });
    await expect(
      db.m.RefreshToken.create({
        userId,
        tokenHash: 'h1',
        familyId: new Types.ObjectId(),
        expiresAt: exp,
      }),
    ).rejects.toThrow(DUP);
    await db.m.PasswordReset.create({ userId, tokenHash: 'p1', expiresAt: exp });
    await expect(
      db.m.PasswordReset.create({ userId, tokenHash: 'p1', expiresAt: exp }),
    ).rejects.toThrow(DUP);
    await db.m.EmailVerification.create({ userId, tokenHash: 'e1', expiresAt: exp });
    await expect(
      db.m.EmailVerification.create({ userId, tokenHash: 'e1', expiresAt: exp }),
    ).rejects.toThrow(DUP);
  });
});

describe('TTL and secondary indexes exist in MongoDB', () => {
  it.each(['refreshTokens', 'passwordResets', 'emailVerifications'])(
    '%s has TTL on expiresAt',
    async (name) => {
      const ttl = findIndex(await indexes(name), { expiresAt: 1 });
      expect(ttl?.expireAfterSeconds).toBe(0);
    },
  );

  it('clicks is a time series collection with metaField=meta and 90-day expiry', async () => {
    const [info] = await db.conn.db!.listCollections({ name: 'clicks' }).toArray();
    expect(info?.type).toBe('timeseries');
    const options = (info as unknown as { options: Record<string, unknown> }).options;
    expect(options.timeseries).toMatchObject({
      timeField: 'timestamp',
      metaField: 'meta',
      granularity: 'seconds',
    });
    expect(options.expireAfterSeconds).toBe(90 * 24 * 60 * 60);
    const list = await indexes('clicks');
    expect(findIndex(list, { 'meta.userId': 1, timestamp: -1 })).toBeDefined();
    expect(findIndex(list, { 'meta.linkId': 1, timestamp: -1 })).toBeDefined();
  });

  it('links has the index set from PLAN §3', async () => {
    const list = await indexes('links');
    expect(findIndex(list, { code: 1 })?.unique).toBe(true);
    expect(findIndex(list, { userId: 1, deletedAt: 1, createdAt: -1 })).toBeDefined();
    expect(findIndex(list, { userId: 1, deletedAt: 1, createdAt: -1, _id: -1 })).toBeDefined();
    // Search is an escaped regex inside the owner's links, so there is no text index.
    expect(list.find((i) => Object.values(i.key).includes('text'))).toBeUndefined();
  });

  it('other indexes from PLAN §3', async () => {
    expect(findIndex(await indexes('users'), { email: 1 })?.unique).toBe(true);
    expect(findIndex(await indexes('refreshTokens'), { userId: 1 })).toBeDefined();
    expect(findIndex(await indexes('linkDailyStats'), { linkId: 1, date: 1 })?.unique).toBe(true);
    expect(findIndex(await indexes('linkDailyStats'), { userId: 1, date: 1 })).toBeDefined();
    expect(findIndex(await indexes('blockedDomains'), { domain: 1 })?.unique).toBe(true);
  });
});

describe('schema defaults', () => {
  it('passwordHash is not selected by default', async () => {
    await db.m.User.create({ email: 'hidden@example.com', name: 'H', passwordHash: 'secret-hash' });
    const plain = await db.m.User.findOne({ email: 'hidden@example.com' }).lean();
    expect(plain).not.toHaveProperty('passwordHash');
    const withHash = await db.m.User.findOne({ email: 'hidden@example.com' })
      .select('+passwordHash')
      .lean();
    expect(withHash?.passwordHash).toBe('secret-hash');
  });

  it('id fields are real ObjectIds: a hex string is cast on write and in filters', async () => {
    const uid = new Types.ObjectId();
    await db.m.Link.create({
      userId: uid.toHexString(),
      code: 'cast-check',
      originalUrl: 'https://e.com/',
    });
    const raw = await db.conn.db!.collection('links').findOne({ code: 'cast-check' });
    expect(raw?.userId).toBeInstanceOf(Types.ObjectId);
    await db.m.RefreshToken.create({
      userId: uid,
      familyId: uid,
      tokenHash: 'cast',
      expiresAt: new Date(Date.now() + 60_000),
    });
    const res = await db.m.RefreshToken.updateMany(
      { userId: uid.toHexString() },
      { $set: { revokedAt: new Date() } },
    );
    expect(res.matchedCount).toBe(1);
  });
});
