import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { ApiError } from '../common/api-error';
import { REDIS } from '../redis/redis.tokens';

export interface HitResult {
  allowed: boolean;
  count: number;
  /** Seconds until the window resets. */
  retryAfter: number;
}

/**
 * Fixed-window counters in Redis, shared by every API instance (test plan SEC-RL-04).
 * Keys look like `rl:{bucket}:{subject}`; subjects are user ids or HMAC'd IPs, never raw IPs.
 */
@Injectable()
export class RateLimiterService {
  private readonly logger = new Logger(RateLimiterService.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Counts one hit. Throws when Redis is unreachable; use `consume` for the §9.8 fail-closed policy. */
  async hit(key: string, limit: number, windowSeconds: number): Promise<HitResult> {
    const res = await this.redis
      .multi()
      .set(key, 0, 'EX', windowSeconds, 'NX')
      .incr(key)
      .ttl(key)
      .exec();
    if (!res) throw new Error('rate limit transaction aborted');
    for (const [err] of res) if (err) throw err;
    const count = Number(res[1]?.[1]);
    const ttl = Number(res[2]?.[1]);
    return { allowed: count <= limit, count, retryAfter: ttl > 0 ? ttl : windowSeconds };
  }

  /**
   * Fail-closed check (auth, link creation): Redis down → 503 SERVICE_UNAVAILABLE,
   * over the limit → 429 RATE_LIMITED with Retry-After.
   */
  async consume(key: string, limit: number, windowSeconds: number): Promise<HitResult> {
    let result: HitResult;
    try {
      result = await this.hit(key, limit, windowSeconds);
    } catch (err) {
      this.logger.warn(`Rate limit store unavailable (fail-closed): ${(err as Error).message}`);
      throw new ApiError('SERVICE_UNAVAILABLE');
    }
    if (!result.allowed) {
      throw new ApiError('RATE_LIMITED', undefined, { retryAfterSeconds: result.retryAfter });
    }
    return result;
  }

  /** Read a counter without changing it. Throws 503 when Redis is down. */
  async peek(key: string): Promise<{ count: number; retryAfter: number }> {
    try {
      const [count, ttl] = await Promise.all([this.redis.get(key), this.redis.ttl(key)]);
      return { count: Number(count ?? 0), retryAfter: ttl > 0 ? ttl : 0 };
    } catch (err) {
      this.logger.warn(`Rate limit store unavailable (fail-closed): ${(err as Error).message}`);
      throw new ApiError('SERVICE_UNAVAILABLE');
    }
  }

  async reset(key: string): Promise<void> {
    try {
      await this.redis.del(key);
    } catch {
      // Not critical: the window expires on its own.
    }
  }
}
