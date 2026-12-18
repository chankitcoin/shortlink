import { Types } from 'mongoose';
import { LinkSort, LinksRepository } from '../src/database/repositories/links.repository';
import { startTestDb, TestDb } from './helpers';

/**
 * The links list must not sort the owner's whole list in memory for every page. Each case takes the
 * query that LinksRepository.list() really sends and asks MongoDB to explain that one, so a change
 * of the sort, the filter or the index is caught.
 */
type Stage = { stage: string; indexName?: string; inputStage?: Stage; inputStages?: Stage[] };
type Sent = { filter: Record<string, unknown>; options: Record<string, unknown> };

const LIST_INDEX = 'userId_1_deletedAt_1_createdAt_-1__id_-1';
const LINKS = 300;
const owner = new Types.ObjectId();
let db: TestDb;
let repo: LinksRepository;

beforeAll(async () => {
  db = await startTestDb();
  repo = new LinksRepository(db.m.Link as never);
  const start = Date.UTC(2026, 0, 1);
  const docs = [owner, new Types.ObjectId()].flatMap((userId, u) =>
    Array.from({ length: LINKS }, (_, i) => ({
      userId,
      code: `idx-${u}-${i}`,
      originalUrl: `https://example.com/${i}`,
      title: i % 5 === 0 ? `promo ${i}` : `page ${i}`,
      isActive: i % 2 === 0,
      // Three links share each timestamp, so `_id` has to break ties.
      createdAt: new Date(start + Math.floor(i / 3) * 1000),
      deletedAt: i % 50 === 49 ? new Date() : null,
    })),
  );
  await db.m.Link.insertMany(docs);
});
afterAll(async () => {
  await db.stop();
});

async function explainList(opts: Partial<Parameters<LinksRepository['list']>[1]>) {
  const sent: Sent[] = [];
  db.conn.set(
    'debug',
    (_coll: string, method: string, filter: Sent['filter'], options: Sent['options']) => {
      if (method === 'find') sent.push({ filter, options });
    },
  );
  try {
    await repo.list(owner, { page: 1, limit: 20, ...opts });
  } finally {
    db.conn.set('debug', false);
  }
  expect(sent).toHaveLength(1);
  const { filter, options } = sent[0]!;
  expect(options).toMatchObject({ limit: 20 });
  const plan = await db.conn
    .db!.collection('links')
    .find(filter, { sort: options.sort as never, skip: options.skip as number, limit: 20 })
    .explain('executionStats');
  const stages: Stage[] = [];
  const walk = (s: Stage) => {
    stages.push(s);
    [s.inputStage, ...(s.inputStages ?? [])].forEach((c) => c && walk(c));
  };
  walk(plan.queryPlanner.winningPlan);
  return {
    names: stages.map((s) => s.stage),
    index: stages.find((s) => s.stage === 'IXSCAN')?.indexName,
    examined: plan.executionStats.totalDocsExamined as number,
    returned: plan.executionStats.nReturned as number,
  };
}

describe('links list reads pages from the index', () => {
  it.each<LinkSort>(['-createdAt', 'createdAt'])(
    'page 1 sorted by %s: no SORT stage, only the page is read',
    async (sort) => {
      const plan = await explainList({ sort });
      expect(plan.names).not.toContain('SORT');
      expect(plan.index).toBe(LIST_INDEX);
      expect(plan).toMatchObject({ returned: 20, examined: 20 });
    },
  );

  it.each([
    ['page 2', { page: 2 }],
    ['search', { q: 'promo' }],
    ['isActive filter', { isActive: true }],
    ['status filter', { status: 'ok' as const }],
  ])('%s: no SORT stage', async (_name, opts) => {
    const plan = await explainList(opts);
    expect(plan.names).not.toContain('SORT');
    expect(plan.index).toBe(LIST_INDEX);
    expect(plan.returned).toBe(20);
  });

  it('pages do not overlap when links share a timestamp', async () => {
    const seen: string[] = [];
    for (let page = 1; page <= 15; page += 1) {
      const { items } = await repo.list(owner, { page, limit: 20 });
      seen.push(...items.map((l) => String(l._id)));
    }
    expect(seen).toHaveLength(LINKS - LINKS / 50);
    expect(new Set(seen).size).toBe(seen.length);
  });
});
