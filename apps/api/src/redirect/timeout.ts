import { envInt } from '../config/env-number';

/** Rejects when `p` takes longer than `ms`. The shared Redis client has no commandTimeout. */
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: NodeJS.Timeout;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      t = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

/** Redis calls on the redirect path: a slow Redis is treated like a dead one (fail-open). */
export const REDIRECT_REDIS_TIMEOUT_MS = envInt('REDIRECT_REDIS_TIMEOUT_MS', 250, {
  min: 1,
  max: 5000,
});
