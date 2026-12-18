import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import Redis from 'ioredis';
import { envInt } from '../config/env-number';
import { REDIS } from '../redis/redis.tokens';
import { REDIRECT_REDIS_TIMEOUT_MS, withTimeout } from './timeout';

export const REDIRECT_RATE_LIMIT_DEFAULT = 300; // per minute per IP (ARCHITECTURE §6)
const WINDOW_MS = 60_000;

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until one more request is allowed (for Retry-After). */
  retryAfter: number;
}

/**
 * Sliding 60 s log in a sorted set: allowed hits only, so a blocked client is let back in as
 * soon as its oldest hit is a minute old. Exact ("the 301st request within any 60 s"), unlike a
 * fixed window which allows up to 2× the limit across a minute boundary.
 * KEYS[1] key, ARGV now, window, limit, member → {allowed 0|1, ms until a slot frees up}.
 */
const SLIDING_LOG = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count < limit then
  redis.call('ZADD', key, now, ARGV[4])
  redis.call('PEXPIRE', key, window)
  return {1, 0}
end
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
return {0, tonumber(oldest[2]) + window - now}
`;

/**
 * Keyed by the hash of the client's network (IPv6: its /64), so no raw IP sits in Redis.
 * Fail-open (ARCHITECTURE §9.8): when Redis is down or slow every redirect is allowed.
 * Auth / link creation use the fail-closed RateLimiterService instead.
 * REDIRECT_RATE_LIMIT=0 turns it off (load tests from one IP, test plan §5 L1).
 */
@Injectable()
export class RedirectRateLimiter {
  private readonly log = new Logger(RedirectRateLimiter.name);
  private lastWarn = 0;
  readonly limit = envInt('REDIRECT_RATE_LIMIT', REDIRECT_RATE_LIMIT_DEFAULT, {
    min: 0,
    max: 1_000_000,
  });

  constructor(@Inject(REDIS) private readonly redis: Redis) {
    if (this.limit === 0) this.log.warn('REDIRECT_RATE_LIMIT=0: the redirect rate limit is OFF');
  }

  static key(clientKey: string): string {
    return `rl:redirect:${clientKey}`;
  }

  async hit(clientKey: string, now = Date.now()): Promise<RateLimitResult> {
    if (!(this.limit > 0)) return { allowed: true, retryAfter: 0 };
    try {
      const member = `${now}-${randomBytes(4).toString('hex')}`;
      const res = (await withTimeout(
        this.redis.eval(
          SLIDING_LOG,
          1,
          RedirectRateLimiter.key(clientKey),
          now,
          WINDOW_MS,
          this.limit,
          member,
        ),
        REDIRECT_REDIS_TIMEOUT_MS,
        'rate limit',
      )) as [number, number];
      const allowed = Number(res[0]) === 1;
      return { allowed, retryAfter: allowed ? 0 : Math.max(1, Math.ceil(Number(res[1]) / 1000)) };
    } catch (err) {
      const t = Date.now();
      if (t - this.lastWarn > 10_000) {
        this.lastWarn = t;
        this.log.warn(`rate limit skipped (redis unavailable): ${(err as Error).message}`);
      }
      return { allowed: true, retryAfter: 0 };
    }
  }
}
