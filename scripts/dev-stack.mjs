// Starts in-memory MongoDB + Redis on free, non-default ports. Ctrl+C to stop.
import { MongoMemoryServer } from 'mongodb-memory-server';
import { RedisMemoryServer } from 'redis-memory-server';
import { assertSafeUri } from './assert-safe-uri.mjs';

const mongo = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } });
const redis = new RedisMemoryServer({ instance: { ip: '127.0.0.1' } });
await redis.start();

const mongoUri = `${mongo.getUri()}shortlink_dev`;
const redisUri = `redis://${await redis.getIp()}:${await redis.getPort()}`;
assertSafeUri(mongoUri, 'MONGODB_URI');
assertSafeUri(redisUri, 'REDIS_URL');

console.log('Dev stack ready (in-memory, data lost on exit). Put in .env:');
console.log(`MONGODB_URI=${mongoUri}`);
console.log(`REDIS_URL=${redisUri}`);

const stop = async () => {
  await Promise.allSettled([mongo.stop(), redis.stop()]);
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
