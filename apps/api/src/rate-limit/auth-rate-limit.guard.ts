import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { clientIp } from '../common/request-context';
import { IpHasher } from './ip-hasher.service';
import { RateLimiterService } from './rate-limiter.service';

/** ARCHITECTURE §6: auth endpoints 10 requests/minute/IP, fail-closed when Redis is down (§9.8). */
export const AUTH_RATE_LIMIT = { limit: 10, windowSeconds: 60 } as const;
/**
 * POST /auth/refresh counts apart: the browser sends it by itself on every page load, so a few
 * colleagues behind one IP would use up the 10 above and be signed out. The token is 256 random
 * bits and cannot be guessed; this limit only protects the database.
 */
export const REFRESH_RATE_LIMIT = { limit: 120, windowSeconds: 60 } as const;

const REFRESH_BUCKET = 'rate-limit:refresh-bucket';
export const UseRefreshRateLimit = () => SetMetadata(REFRESH_BUCKET, true);

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  constructor(
    private readonly limiter: RateLimiterService,
    private readonly ipHasher: IpHasher,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const isRefresh = this.reflector.get<boolean>(REFRESH_BUCKET, ctx.getHandler()) === true;
    const [bucket, { limit, windowSeconds }] = isRefresh
      ? (['refresh', REFRESH_RATE_LIMIT] as const)
      : (['auth', AUTH_RATE_LIMIT] as const);
    const key = `rl:${bucket}:${this.ipHasher.hashNetwork(clientIp(req))}`;
    await this.limiter.consume(key, limit, windowSeconds);
    return true;
  }
}
