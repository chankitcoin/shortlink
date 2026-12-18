import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { Model } from 'mongoose';
import type { Request } from 'express';
import { ApiError } from '../common/api-error';
import { AuthedRequest } from '../common/request-context';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { User } from '../database/schemas';
import type { AccessTokenPayload } from './auth.service';

const OBJECT_ID_HEX = /^[0-9a-f]{24}$/;

/**
 * Bearer access JWT (HS256 only, so alg=none or RS/HS confusion is rejected). The user must still
 * exist, so a token of a deleted account stops working at once (test plan §2.14), and so do
 * tokens issued before the last password reset.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    @InjectModel(User.name) private readonly users: Model<User>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    const match =
      typeof header === 'string' ? /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(header) : null;
    if (!match?.[1]) throw new ApiError('UNAUTHORIZED');

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(match[1], {
        algorithms: ['HS256'],
      });
    } catch {
      throw new ApiError('UNAUTHORIZED');
    }
    if (
      payload.typ !== 'access' ||
      typeof payload.sub !== 'string' ||
      !OBJECT_ID_HEX.test(payload.sub)
    ) {
      throw new ApiError('UNAUTHORIZED');
    }

    const user = await this.users
      .findById(payload.sub, { emailVerified: 1, sessionsValidFrom: 1 })
      .lean<{ emailVerified: boolean; sessionsValidFrom?: Date | null }>()
      .exec();
    if (!user) throw new ApiError('UNAUTHORIZED');
    // `iat` has 1 s resolution, so compare whole seconds.
    const validFrom = Math.floor((user.sessionsValidFrom?.getTime() ?? 0) / 1000);
    if (!((payload.iat ?? 0) >= validFrom)) throw new ApiError('UNAUTHORIZED');
    req.user = { id: payload.sub, emailVerified: user.emailVerified };
    return true;
  }
}

/** Use after JwtAuthGuard on routes that need a confirmed email, e.g. POST /links (§9.2). */
@Injectable()
export class EmailVerifiedGuard implements CanActivate {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.user) throw new ApiError('UNAUTHORIZED');
    // Without mail nobody can verify. The account stays unverified, so the rule is back with mail.
    if (!req.user.emailVerified && this.config.mailProvider !== 'none') {
      throw new ApiError('EMAIL_NOT_VERIFIED', 'Verify your email address before creating links');
    }
    return true;
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * True when a state-changing request may come from this browser context.
 * - Origin present (every browser sends it on POST/PATCH/DELETE): it must be one of ours.
 *   An attacker page cannot forge it; `null` (sandboxed frame, file://) is refused.
 * - No Origin: refuse when Sec-Fetch-Site says another site (cross-site, or same-site such as
 *   a sibling subdomain); allow when it is absent (curl, server-to-server) or same-origin/none.
 */
export function isSameOriginRequest(
  headers: Request['headers'],
  allowedOrigins: readonly string[],
): boolean {
  const origin = headers.origin;
  if (origin !== undefined) return allowedOrigins.includes(origin);
  const site = headers['sec-fetch-site'];
  return site === undefined || site === 'same-origin' || site === 'none';
}

/**
 * CSRF defence for every POST/PATCH/DELETE (registered as a global guard in AuthModule), on top
 * of SameSite=Lax cookies and JSON-only bodies (test plan SEC-CSRF-01). Runs before the auth
 * and rate-limit guards, so a refused request costs no quota.
 */
@Injectable()
export class SameOriginGuard implements CanActivate {
  private readonly allowed: string[];

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.allowed = [...new Set([config.appUrl, config.apiUrl])];
  }

  canActivate(ctx: ExecutionContext): boolean {
    if (ctx.getType() !== 'http') return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(req.method)) return true;
    if (!isSameOriginRequest(req.headers, this.allowed)) {
      throw new ApiError('FORBIDDEN', 'Cross-site request refused');
    }
    return true;
  }
}
