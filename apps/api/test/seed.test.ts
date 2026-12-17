import { startTestDb, TestDb } from './helpers';
import { runSeed } from '../src/seed/seed';
import { systemScope } from '../src/database/owner-scope.plugin';

let db: TestDb;
beforeAll(async () => {
  db = await startTestDb('shortlink_seed_test');
});
afterAll(async () => {
  await db.stop();
});

describe('seed script', () => {
  it('creates 2 users, links in every state and 30 days of clicks; re-run is idempotent', async () => {
    const now = new Date('2026-12-17T05:00:00Z');
    const first = await runSeed(db.conn, { password: 'test-only-password', now });
    expect(first.users).toHaveLength(2);
    expect(first.clicks).toBeGreaterThan(1000);

    const all = await systemScope(db.m.Link.find({})).lean();
    expect(all.some((l) => l.isActive && l.status === 'ok' && !l.deletedAt)).toBe(true);
    expect(all.some((l) => !l.isActive)).toBe(true);
    expect(all.some((l) => l.status === 'flagged')).toBe(true);
    expect(all.some((l) => l.status === 'blocked')).toBe(true);
    expect(all.some((l) => l.deletedAt)).toBe(true);
    expect(all.every((l) => l.code === l.code.toLowerCase())).toBe(true);

    const oldest = await systemScope(db.m.Click.findOne({}).sort({ timestamp: 1 })).lean();
    expect(now.getTime() - oldest!.timestamp.getTime()).toBeLessThanOrEqual(31 * 86400_000);
    expect(all.reduce((s, l) => s + l.clickCount, 0)).toBe(first.clicks);

    // linkDailyStats dates are Bangkok midnights (17:00 UTC)
    const stat = await systemScope(db.m.LinkDailyStat.findOne({})).lean();
    expect(stat!.date.getUTCHours()).toBe(17);

    const second = await runSeed(db.conn, { password: 'test-only-password', now });
    expect(await db.m.User.countDocuments({})).toBe(2);
    expect(await systemScope(db.m.Link.countDocuments({})).exec()).toBe(second.links);
    expect(await systemScope(db.m.Click.countDocuments({})).exec()).toBe(second.clicks);
  });
});
