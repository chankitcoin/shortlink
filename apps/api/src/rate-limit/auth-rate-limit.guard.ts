import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { clientIp } from '../common/request-context';
import { IpHasher } from './ip-hasher.service';
import { RateLimiterService } from './rate-limiter.service';

/** ARCHITECTURE §6: auth endpoints 10 requests/minute/IP, fail-closed when Redis is down (§9.8). */
export const AUTH_RATE_LIMIT = { limit: 10, windowSeconds: 60 } as const;

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  constructor(
    private readonly limiter: RateLimiterService,
    private readonly ipHasher: IpHasher,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const key = `rl:auth:${this.ipHasher.hashNetwork(clientIp(req))}`;
    await this.limiter.consume(key, AUTH_RATE_LIMIT.limit, AUTH_RATE_LIMIT.windowSeconds);
    return true;
  }
}
