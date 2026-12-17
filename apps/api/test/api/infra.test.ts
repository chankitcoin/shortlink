/** Self-test of the API test infrastructure. Runs now, before the app exists. */
import { assertTestMongoUri, assertTestRedisUrl, redisCmd, startInfra } from './infra';

describe('API test infra guards', () => {
  it.each([
    'mongodb://localhost:27017/shortlink_test_api',
    'mongodb://127.0.0.1/shortlink_test_api',
    'mongodb://db.example.com:30000/shortlink_test_api',
    'mongodb+srv://cluster.example.net/shortlink_test_api',
    'mongodb://127.0.0.1:30000/openbot',
    'mongodb://127.0.0.1:30000/shortlink',
    'mongodb://127.0.0.1:30000/shortlink_prod',
  ])('refuses %s', (uri) => {
    expect(() => assertTestMongoUri(uri)).toThrow();
  });

  it('accepts a local throwaway database', () => {
    expect(() =>
      assertTestMongoUri('mongodb://127.0.0.1:41234/shortlink_test_api?replicaSet=testset'),
    ).not.toThrow();
  });

  it('refuses remote Redis and local 6379 outside CI', () => {
    const ci = process.env.GITHUB_ACTIONS;
    try {
      delete process.env.GITHUB_ACTIONS;
      expect(() => assertTestRedisUrl('redis://cache.example.com:6380')).toThrow();
      expect(() => assertTestRedisUrl('redis://127.0.0.1:6379')).toThrow();
      expect(() => assertTestRedisUrl('redis://127.0.0.1:41235')).not.toThrow();
    } finally {
      if (ci === undefined) delete process.env.GITHUB_ACTIONS;
      else process.env.GITHUB_ACTIONS = ci;
    }
  });
});

describe('API test infra start/stop', () => {
  it('starts private Mongo + Redis, then stops Redis on request', async () => {
    const infra = await startInfra({ ownRedis: true, dbName: 'shortlink_test_infra' });
    try {
      expect(infra.mongoUri).toContain('/shortlink_test_infra');
      expect(await redisCmd(infra.redisUrl, ['PING'])).toMatch(/^\+PONG/);
      await infra.stopRedis();
      await expect(redisCmd(infra.redisUrl, ['PING'], 1000)).rejects.toThrow();
    } finally {
      await infra.stop();
    }
  }, 180_000);
});
