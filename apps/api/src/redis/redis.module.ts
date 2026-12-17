import { Global, Inject, Logger, Module, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { assertProjectRedisUri } from '../database/safe-uri';
import { LinkCacheService } from './link-cache.service';
import { REDIS } from './redis.tokens';

export { REDIS };

/**
 * Commands fail at once while Redis is down (no offline queue, one retry), so callers can apply
 * the §9.8 policy: fail-closed for auth/link creation, fail-open for redirect.
 */
export function createRedisClient(url: string): Redis {
  assertProjectRedisUri(url);
  const logger = new Logger('Redis');
  const client = new Redis(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    retryStrategy: (times) => Math.min(times * 200, 2000),
  });
  let lastError = 0;
  client.on('error', (err: Error) => {
    if (Date.now() - lastError > 10_000) logger.warn(`Redis error: ${err.message}`);
    lastError = Date.now();
  });
  return client;
}

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      useFactory: () => {
        const url = process.env.REDIS_URL;
        if (!url) throw new Error('REDIS_URL is not set');
        return createRedisClient(url);
      },
    },
    LinkCacheService,
  ],
  exports: [REDIS, LinkCacheService],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onModuleDestroy(): Promise<void> {
    this.redis.disconnect();
  }
}
