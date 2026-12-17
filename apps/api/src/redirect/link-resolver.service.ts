import { Inject, Injectable, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { LinksRepository } from '../database/repositories/links.repository';
import { REDIS } from '../redis/redis.tokens';
import { LINK_CACHE_TTL_SECONDS, LinkCacheService } from '../redis/link-cache.service';
import type { LinkStatus } from '../database/schemas/link.schema';
import { REDIRECT_REDIS_TIMEOUT_MS, withTimeout } from './timeout';

/** A cached "not found" (`'0'`) lives this long, so a new link shows up within a minute even without invalidation. */
export const LINK_CACHE_MISS_TTL_SECONDS = 60;

/** What the redirect needs about a link. Stored as JSON in `link:{code}`. */
export interface ResolvedLink {
  id: string;
  userId: string;
  url: string;
  active: boolean;
  status: LinkStatus;
  /** expiresAt as epoch ms, or null. */
  exp: number | null;
}

/** Cache value for "no such link" (unknown or soft-deleted code). */
const MISS = '0';

export type ResolveSource = 'cache' | 'db';

/**
 * Cache-aside lookup (ARCHITECTURE §3, §9.8):
 * Redis `link:{code}` → on miss MongoDB → write back (1 h, or 60 s for "not found").
 * Redis errors never fail the lookup; MongoDB errors do (the caller answers 503).
 */
@Injectable()
export class LinkResolver {
  private readonly log = new Logger(LinkResolver.name);
  private lastWarn = 0;
  /** Fail fast (→ 503) instead of letting Mongoose buffer for 10 s when MongoDB is gone. */
  private readonly dbTimeoutMs = Number(process.env.REDIRECT_DB_TIMEOUT_MS ?? 3000);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly links: LinksRepository,
  ) {}

  /** `code` must already be normalised and format-checked by the caller. */
  async resolve(code: string): Promise<{ link: ResolvedLink | null; source: ResolveSource }> {
    const key = LinkCacheService.key(code);

    let cached: string | null = null;
    try {
      cached = await withTimeout(this.redis.get(key), REDIRECT_REDIS_TIMEOUT_MS, 'cache read');
    } catch (err) {
      this.warn(`cache read failed, reading MongoDB: ${(err as Error).message}`);
    }
    if (cached !== null) {
      const link = cached === MISS ? null : parse(cached);
      if (cached === MISS || link) return { link, source: 'cache' };
    }

    const doc = await withTimeout(
      this.links.findForRedirect(code),
      this.dbTimeoutMs,
      'MongoDB lookup',
    );
    const link: ResolvedLink | null = doc
      ? {
          id: String((doc as { _id?: unknown })._id),
          userId: String(doc.userId),
          url: doc.originalUrl,
          active: doc.isActive,
          status: doc.status,
          exp: doc.expiresAt ? new Date(doc.expiresAt).getTime() : null,
        }
      : null;

    this.redis
      .set(
        key,
        link ? JSON.stringify(link) : MISS,
        'EX',
        link ? LINK_CACHE_TTL_SECONDS : LINK_CACHE_MISS_TTL_SECONDS,
      )
      .catch((err: Error) => this.warn(`cache write failed: ${err.message}`));

    return { link, source: 'db' };
  }

  private warn(msg: string) {
    const now = Date.now();
    if (now - this.lastWarn < 10_000) return;
    this.lastWarn = now;
    this.log.warn(msg);
  }
}

function parse(raw: string): ResolvedLink | null {
  try {
    const v = JSON.parse(raw) as ResolvedLink;
    return typeof v?.url === 'string' && typeof v.id === 'string' ? v : null;
  } catch {
    return null;
  }
}
