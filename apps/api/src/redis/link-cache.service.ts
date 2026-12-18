import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { normalizeCode } from '@shortlink/shared';
import { REDIS } from './redis.tokens';

/** TTL of a cached redirect entry (ARCHITECTURE §3). */
export const LINK_CACHE_TTL_SECONDS = 60 * 60;
/**
 * How long an invalidation is remembered. Longer than any redirect lookup can take
 * (REDIRECT_DB_TIMEOUT_MS is capped at half of it).
 */
export const LINK_CACHE_FENCE_SECONDS = 20;
/** Wait between attempts to repeat an invalidation that Redis did not accept. */
export const INVALIDATE_RETRY_MS = 2000;
/** Bound for codes waiting for a retry; beyond it the 1 h TTL is the fallback. */
const MAX_PENDING = 50_000;
const CHUNK = 500;

/** KEYS: entry, fence. ARGV: value, ttl, fence seen before the lookup ('' = none). */
const FILL = `
if (redis.call('GET', KEYS[2]) or '') ~= ARGV[3] then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
return 1
`;

/**
 * Owner of the redirect cache, shared by the redirect handler (reads/fills) and the
 * links/account/safety code (invalidates). Key: `link:{code}`, code always lower-case.
 *
 * A redirect reads MongoDB and then fills the cache. If the link is disabled or blocked between
 * those two steps, a plain SET would bring the old value back for an hour. So `invalidate` also
 * writes a new random fence value, `read` returns the current one, and `fill` does nothing when
 * the fence changed in between. A lookup that starts after the change is cached as usual.
 */
@Injectable()
export class LinkCacheService implements OnModuleDestroy {
  private readonly logger = new Logger(LinkCacheService.name);
  private readonly pending = new Set<string>();
  private retryTimer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  static key(code: string): string {
    return `link:${normalizeCode(code)}`;
  }

  static fenceKey(code: string): string {
    return `linkfence:${normalizeCode(code)}`;
  }

  /** The cached value (null = none) and the fence to hand to `fill` after a lookup. */
  async read(code: string): Promise<{ value: string | null; fence: string }> {
    const [value, fence] = await this.redis.mget(
      LinkCacheService.key(code),
      LinkCacheService.fenceKey(code),
    );
    return { value: value ?? null, fence: fence ?? '' };
  }

  /** Cache what a lookup just read. False = skipped because the link changed meanwhile. */
  async fill(code: string, value: string, ttlSeconds: number, fence: string): Promise<boolean> {
    const res = await this.redis.eval(
      FILL,
      2,
      LinkCacheService.key(code),
      LinkCacheService.fenceKey(code),
      value,
      ttlSeconds,
      fence,
    );
    return Number(res) === 1;
  }

  /**
   * Returns false when Redis did not accept the delete. The codes are then retried in the
   * background until it does, so a disabled or blocked link does not come back from the cache
   * after a Redis outage (a restart of this process leaves the ≤ 1 h TTL as the fallback).
   */
  async invalidate(codes: string[]): Promise<boolean> {
    if (codes.length === 0) return true;
    try {
      await this.drop(codes);
      return true;
    } catch (err) {
      this.logger.warn(
        `Could not invalidate ${codes.length} link cache key(s), will retry: ${(err as Error).message}`,
      );
      for (const c of codes) if (this.pending.size < MAX_PENDING) this.pending.add(c);
      this.scheduleRetry();
      return false;
    }
  }

  onModuleDestroy(): void {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
  }

  private async drop(codes: string[]): Promise<void> {
    for (let i = 0; i < codes.length; i += CHUNK) {
      const chunk = codes.slice(i, i + CHUNK);
      const tx = this.redis.multi();
      for (const c of chunk) {
        tx.set(LinkCacheService.fenceKey(c), randomUUID(), 'EX', LINK_CACHE_FENCE_SECONDS);
      }
      tx.del(...chunk.map((c) => LinkCacheService.key(c)));
      const res = await tx.exec();
      if (!res) throw new Error('transaction aborted');
      for (const [err] of res) if (err) throw err;
    }
  }

  private scheduleRetry(): void {
    if (this.closed || this.retryTimer || this.pending.size === 0) return;
    this.retryTimer = setTimeout(() => void this.retry(), INVALIDATE_RETRY_MS);
    this.retryTimer.unref();
  }

  private async retry(): Promise<void> {
    this.retryTimer = null;
    const codes = [...this.pending];
    try {
      await this.drop(codes);
      for (const c of codes) this.pending.delete(c);
      this.logger.log(`Invalidated ${codes.length} link cache key(s) after a Redis outage`);
    } catch {
      // Still down; the timer below tries again.
    }
    this.scheduleRetry();
  }
}
