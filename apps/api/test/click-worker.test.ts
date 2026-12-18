import { Types } from 'mongoose';
import { UnrecoverableError } from 'bullmq';
import { startTestDb, TestDb } from './helpers';
import { systemScope } from '../src/database/owner-scope.plugin';
import { ClickWorker } from '../src/clicks/click.worker';
import { ClickJobData } from '../src/clicks/clicks.queue';
import { Click, Link } from '../src/database/schemas';
import { Model } from 'mongoose';

let db: TestDb;
const userId = new Types.ObjectId();

function job(linkId: string, extra: Partial<ClickJobData> = {}) {
  return {
    data: {
      linkId,
      userId: String(userId),
      ts: Date.now(),
      ipHash: 'a'.repeat(64),
      country: 'TH',
      device: 'mobile',
      browser: 'Chrome',
      referrer: 'direct',
      ...extra,
    } as ClickJobData,
  };
}

function worker(batchSize: number, flushMs = 20) {
  const w = new ClickWorker(
    db.m.Click as unknown as Model<Click>,
    db.m.Link as unknown as Model<Link>,
  );
  Object.assign(w.opts, { batchSize, flushMs });
  return w;
}

beforeAll(async () => {
  db = await startTestDb('shortlink_worker_test');
});
afterAll(async () => {
  await db.stop();
});
beforeEach(async () => {
  await systemScope(db.m.Link.deleteMany({}));
  await systemScope(db.m.Click.deleteMany({}));
});

describe('ClickWorker batching', () => {
  it('250 jobs → 3 insertMany calls (100+100+50) and exact $inc per link', async () => {
    const [a, b] = await db.m.Link.create([
      { userId, code: 'wk-a', originalUrl: 'https://a.example' },
      { userId, code: 'wk-b', originalUrl: 'https://b.example' },
    ]);
    const w = worker(100);
    const insertSpy = jest.spyOn(db.m.Click, 'insertMany');
    const jobs = Array.from({ length: 250 }, (_, i) => job(String(i % 5 === 0 ? b!._id : a!._id)));
    await Promise.all(jobs.map((j) => w.process(j)));

    expect(insertSpy).toHaveBeenCalledTimes(3);
    expect(insertSpy.mock.calls.map((c) => (c[0] as unknown[]).length)).toEqual([100, 100, 50]);
    insertSpy.mockRestore();
    expect(await systemScope(db.m.Click.countDocuments({}))).toBe(250);
    const counts = await systemScope(db.m.Link.find({}, { code: 1, clickCount: 1 })).lean();
    expect(Object.fromEntries(counts.map((l) => [l.code, l.clickCount]))).toEqual({
      'wk-a': 200,
      'wk-b': 50,
    });
  });

  it('stores the click time from the job, not the write time', async () => {
    const l = await db.m.Link.create({ userId, code: 'wk-t', originalUrl: 'https://t.example' });
    const ts = Date.UTC(2026, 11, 1, 12, 0, 0);
    await worker(10).process(job(String(l._id), { ts }));
    const c = await systemScope(db.m.Click.findOne({ 'meta.linkId': l._id })).lean();
    expect(c?.timestamp.getTime()).toBe(ts);
  });

  it('a partial batch is flushed after flushMs', async () => {
    const l = await db.m.Link.create({ userId, code: 'wk-f', originalUrl: 'https://f.example' });
    const started = Date.now();
    await worker(1000, 50).process(job(String(l._id)));
    expect(Date.now() - started).toBeGreaterThanOrEqual(45);
    expect(await systemScope(db.m.Click.countDocuments({}))).toBe(1);
  });

  it('malformed job ids are rejected as unrecoverable (no retry)', async () => {
    await expect(worker(10).process(job('not-an-id'))).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(
      worker(10).process(job(String(new Types.ObjectId()), { userId: '{"$ne":1}' })),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('a failed write rejects every job of the batch so BullMQ retries them', async () => {
    const w = worker(3);
    const spy = jest.spyOn(db.m.Click, 'insertMany').mockRejectedValueOnce(new Error('boom'));
    const id = String(new Types.ObjectId());
    const results = await Promise.allSettled([1, 2, 3].map(() => w.process(job(id))));
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    spy.mockRestore();
  });

  it('clickCount fails after the clicks are stored → retried alone, no duplicate clicks', async () => {
    const l = await db.m.Link.create({ userId, code: 'wk-i', originalUrl: 'https://i.example' });
    const spy = jest.spyOn(db.m.Link, 'bulkWrite').mockRejectedValueOnce(new Error('boom'));
    const w = worker(3);
    const run = () => Promise.allSettled([1, 2, 3].map(() => w.process(job(String(l._id)))));
    const first = await run();
    // What BullMQ does: rejected jobs run again.
    if (first.some((r) => r.status === 'rejected')) await run();
    spy.mockRestore();
    expect(await systemScope(db.m.Click.countDocuments({}))).toBe(3);
    const after = await systemScope(db.m.Link.findOne({ code: 'wk-i' })).lean();
    expect(after?.clickCount).toBe(3);
  });

  it('clickCount keeps failing → the jobs still finish, clicks are stored once', async () => {
    const l = await db.m.Link.create({ userId, code: 'wk-j', originalUrl: 'https://j.example' });
    const spy = jest.spyOn(db.m.Link, 'bulkWrite').mockRejectedValue(new Error('boom'));
    await worker(1).process(job(String(l._id)));
    spy.mockRestore();
    expect(await systemScope(db.m.Click.countDocuments({}))).toBe(1);
  });

  it('one invalid job does not fail the others of its batch', async () => {
    const l = await db.m.Link.create({ userId, code: 'wk-v', originalUrl: 'https://v.example' });
    const w = worker(3);
    const bad = { country: 'TOO-LONG' };
    const res = await Promise.allSettled(
      [{}, bad, {}].map((extra) => w.process(job(String(l._id), extra))),
    );
    expect(res.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect((res[1] as PromiseRejectedResult).reason).toBeInstanceOf(UnrecoverableError);
    expect(await systemScope(db.m.Click.countDocuments({}))).toBe(2);
  });

  it('a partly refused insert rejects only the refused clicks', async () => {
    const l = await db.m.Link.create({ userId, code: 'wk-p', originalUrl: 'https://p.example' });
    const err = Object.assign(new Error('bulk'), { writeErrors: [{ index: 1 }] });
    const spy = jest.spyOn(db.m.Click, 'insertMany').mockRejectedValueOnce(err);
    const w = worker(3);
    const res = await Promise.allSettled([1, 2, 3].map(() => w.process(job(String(l._id)))));
    spy.mockRestore();
    expect(res.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    const after = await systemScope(db.m.Link.findOne({ code: 'wk-p' })).lean();
    expect(after?.clickCount).toBe(2);
  });

  it('flush() on shutdown writes what is buffered', async () => {
    const l = await db.m.Link.create({ userId, code: 'wk-s', originalUrl: 'https://s.example' });
    const w = worker(100, 60_000);
    const p = w.process(job(String(l._id)));
    await w.flush();
    await p;
    expect(await systemScope(db.m.Click.countDocuments({}))).toBe(1);
  });
});
