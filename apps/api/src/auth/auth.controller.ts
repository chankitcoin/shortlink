import { Body, Controller, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { ClientIp } from '../common/request-context';
import { AuthRateLimitGuard, UseSessionRateLimit } from '../rate-limit/auth-rate-limit.guard';
import { REFRESH_TOKEN_TTL_SECONDS } from '../database/constants';
import { ApiError } from '../common/api-error';
import { AuthService, RefreshBusyError, UserView } from './auth.service';
import {
  EmailCaptchaDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth.dto';

export const REFRESH_COOKIE = 'refresh_token';

/** ARCHITECTURE §4: httpOnly; Secure; SameSite=Lax; Path=/api/v1/auth; 30 days. */
export const REFRESH_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/api/v1/auth',
};

function readRefreshCookie(req: Request): string | undefined {
  const value: unknown = req.cookies?.[REFRESH_COOKIE];
  return typeof value === 'string' ? value : undefined;
}

@Controller('auth')
@UseGuards(AuthRateLimitGuard)
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @HttpCode(201)
  async register(@Body() dto: RegisterDto, @ClientIp() ip: string): Promise<{ user: UserView }> {
    return { user: await this.auth.register(dto, ip) };
  }

  @Post('verify-email')
  @HttpCode(204)
  async verifyEmail(@Body() dto: VerifyEmailDto): Promise<void> {
    await this.auth.verifyEmail(dto);
  }

  @Post('resend-verification')
  @HttpCode(204)
  async resend(@Body() dto: EmailCaptchaDto, @ClientIp() ip: string): Promise<void> {
    await this.auth.resendVerification(dto, ip);
  }

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ accessToken: string; user: UserView }> {
    const { accessToken, refreshToken, user } = await this.auth.login(dto, ip);
    this.setRefreshCookie(res, refreshToken);
    return { accessToken, user };
  }

  @Post('refresh')
  @UseSessionRateLimit()
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ accessToken: string }> {
    try {
      const { accessToken, refreshToken } = await this.auth.refresh(readRefreshCookie(req));
      this.setRefreshCookie(res, refreshToken);
      return { accessToken };
    } catch (err) {
      // Only a dead session clears the cookie. After a database error, or when one of many tabs
      // is refused, the cookie in the browser may still be (or already be replaced by) a good one.
      const dead =
        err instanceof ApiError &&
        err.code === 'UNAUTHORIZED' &&
        !(err instanceof RefreshBusyError);
      if (dead) res.clearCookie(REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS);
      throw err;
    }
  }

  @Post('logout')
  @UseSessionRateLimit()
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(readRefreshCookie(req));
    res.clearCookie(REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS);
  }

  @Post('forgot-password')
  @HttpCode(204)
  async forgot(@Body() dto: EmailCaptchaDto, @ClientIp() ip: string): Promise<void> {
    await this.auth.forgotPassword(dto, ip);
  }

  @Post('reset-password')
  @HttpCode(204)
  async reset(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.auth.resetPassword(dto);
  }

  private setRefreshCookie(res: Response, token: string): void {
    res.cookie(REFRESH_COOKIE, token, {
      ...REFRESH_COOKIE_OPTIONS,
      maxAge: REFRESH_TOKEN_TTL_SECONDS * 1000,
    });
  }
}
