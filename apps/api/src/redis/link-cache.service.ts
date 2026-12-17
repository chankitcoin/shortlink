import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { normalizeCode } from '@shortlink/shared';
import { REDIS } from './redis.tokens';

/** TTL of a cached redirect entry (ARCHITECTURE §3). */
export const LINK_CACHE_TTL_SECONDS = 60 * 60;

/**
 * Owner of the redirect cache key name, shared by the redirect handler (reads/writes)
 * and the links/account code (invalidates). Key: `link:{code}`, code always lower-case.
 */
@Injectable()
export class LinkCacheService {
  private readonly logger = new Logger(LinkCacheService.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  static key(code: string): string {
    return `link:${normalizeCode(code)}`;
  }

  /**
   * Best effort: if Redis is down the entry expires by TTL anyway (≤ 1 h), and the redirect
   * handler re-checks Mongo on a miss. Returns false when the delete could not be sent.
   */
  async invalidate(codes: string[]): Promise<boolean> {
    if (codes.length === 0) return true;
    try {
      for (let i = 0; i < codes.length; i += 500) {
        await this.redis.del(...codes.slice(i, i + 500).map((c) => LinkCacheService.key(c)));
      }
      return true;
    } catch (err) {
      this.logger.warn(
        `Could not invalidate ${codes.length} link cache key(s): ${(err as Error).message}`,
      );
      return false;
    }
  }
}
