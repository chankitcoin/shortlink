import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Types } from 'mongoose';
import { startTestDb, TestDb } from './helpers';
import { bootRedirectApp, startTestRedis } from './redirect-helpers';
import { ClicksQueue } from '../src/clicks/clicks.queue';
import { startApp } from './app-helpers';

/** ARCHITECTURE §9.8: Redis down → redirect still works from MongoDB (fail-open). */
let db: TestDb;
let redisSrv: Awaited<ReturnType<typeof startTestRedis>>;
let app: INestApplication;

beforeAll(async () => {
  [db, redisSrv] = await Promise.all([startTestDb('shortlink_redis_down_test'), startTestRedis()]);
  app = await bootRedirectApp({
    mongoUri: db.uri,
    redisUrl: redisSrv.url,
    REDIRECT_RATE_LIMIT: '3',
  });
  await db.m.Link.create({
    userId: new Types.ObjectId(),
    code: 'still-up',
    originalUrl: 'https://dest.example/',
  });
  await db.m.Link.create({
    userId: new Types.ObjectId(),
    code: 'off-down',
    originalUrl: 'https://dest.example/',
    isActive: false,
  });
  await redisSrv.stop();
  await new Promise((r) => setTimeout(r, 300)); // let ioredis notice the dropped connection
});
afterAll(async () => {
  await app?.close();
  await db?.stop();
});

describe('Redis down', () => {
  it('redirect reads MongoDB, skips click recording and rate limit, answers fast', async () => {
    const queue = app.get(ClicksQueue);
    const before = queue.droppedCount;
    const started = Date.now();
    // Limit is 3/min; with Redis down it must not block, so 10 from one IP all pass.
    for (let i = 0; i < 10; i++) {
      const res = await request(app.getHttpServer())
        .get('/api/v1/r/still-up')
        .set('x-forwarded-for', '192.0.2.9')
        .set('user-agent', 'Mozilla/5.0 (X11; Linux x86_64) Firefox/133.0')
        .expect(302);
      expect(res.headers.location).toBe('https://dest.example/');
    }
    const perRequest = (Date.now() - started) / 10;
    expect(perRequest).toBeLessThan(300);
    await new Promise((r) => setTimeout(r, 100));
    expect(queue.droppedCount - before).toBe(10);
  });

  it('link states still apply without the cache', async () => {
    await request(app.getHttpServer()).get('/api/v1/r/off-down').expect(410);
    await request(app.getHttpServer()).get('/api/v1/r/missing-1').expect(404);
  });
});

describe('health with Redis down', () => {
  it('GET /api/v1/health → 200 degraded, redis down', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toMatchObject({ status: 'degraded', mongo: 'up', redis: 'down' });
  });
});

describe('MongoDB down too', () => {
  it('cache miss with no database → 503 SERVICE_UNAVAILABLE, not a hang', async () => {
    await db.conn.close();
    await db.stop();
    const started = Date.now();
    const res = await request(app.getHttpServer())
      .get('/api/v1/r/still-up')
      .set('accept', 'application/json');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(Date.now() - started).toBeLessThan(5_000);
    const health = await request(app.getHttpServer()).get('/api/v1/health').expect(503);
    expect(health.body).toMatchObject({ status: 'down', mongo: 'down', redis: 'down' });
  }, 40_000);
});

describe('shutdown with Redis down', () => {
  it('app with the click worker on closes in a few seconds, not a hang', async () => {
    const t = await startApp({ redisDown: true });
    const started = Date.now();
    await t.close();
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 40_000);
});
