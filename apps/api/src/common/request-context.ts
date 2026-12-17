import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/** What JwtAuthGuard puts on the request. `id` is the only owner id services may use. */
export interface AuthUser {
  id: string;
  emailVerified: boolean;
}

export type AuthedRequest = Request & { user?: AuthUser };

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  if (!req.user) throw new Error('CurrentUser used on a route without JwtAuthGuard');
  return req.user;
});

/**
 * Client IP as Express resolved it. With `trust proxy` off (default) X-Forwarded-For is ignored,
 * so a client cannot pick its own IP to dodge rate limits (test plan SEC-BF-03).
 */
export function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export const ClientIp = createParamDecorator((_: unknown, ctx: ExecutionContext): string =>
  clientIp(ctx.switchToHttp().getRequest<Request>()),
);
