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
 * exist, so a token of a deleted account stops working at once (test plan §2.14).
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
      .findById(payload.sub, { emailVerified: 1 })
      .lean<{ emailVerified: boolean }>()
      .exec();
    if (!user) throw new ApiError('UNAUTHORIZED');
    req.user = { id: payload.sub, emailVerified: user.emailVerified };
    return true;
  }
}

/** Use after JwtAuthGuard on routes that need a confirmed email, e.g. POST /links (§9.2). */
@Injectable()
export class EmailVerifiedGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.user) throw new ApiError('UNAUTHORIZED');
    if (!req.user.emailVerified) {
      throw new ApiError('EMAIL_NOT_VERIFIED', 'Verify your email address before creating links');
    }
    return true;
  }
}

/**
 * CSRF defence for cookie-authenticated routes (/auth/refresh, /auth/logout), on top of
 * SameSite=Lax: a browser request from another site is refused (test plan SEC-CSRF-01).
 * Requests without Origin/Sec-Fetch-Site (curl, server-to-server) are allowed.
 */
@Injectable()
export class SameOriginGuard implements CanActivate {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    const site = req.headers['sec-fetch-site'];
    if (site === 'cross-site') throw new ApiError('FORBIDDEN', 'Cross-site request refused');
    const origin = req.headers.origin;
    if (origin && origin !== this.config.appUrl && origin !== this.config.apiUrl) {
      throw new ApiError('FORBIDDEN', 'Cross-site request refused');
    }
    return true;
  }
}
