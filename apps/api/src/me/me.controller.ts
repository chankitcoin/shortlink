import { Body, Controller, Get, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiError } from '../common/api-error';
import { AuthUser, CurrentUser } from '../common/request-context';
import { AuthService, UserView } from '../auth/auth.service';
import { PasswordDto } from '../auth/dto/auth.dto';
import { JwtAuthGuard } from '../auth/guards';
import { REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS } from '../auth/auth.controller';
import { AuthRateLimitGuard } from '../rate-limit/auth-rate-limit.guard';
import { AccountDeletionService } from './account-deletion.service';

@Controller('me')
@UseGuards(JwtAuthGuard)
export class MeController {
  constructor(
    private readonly auth: AuthService,
    private readonly deletion: AccountDeletionService,
  ) {}

  @Get()
  async me(@CurrentUser() user: AuthUser): Promise<{ user: UserView }> {
    return { user: await this.auth.getUser(user.id) };
  }

  /**
   * §10.4: POST /me/delete with the password. A wrong password is 403 INVALID_CREDENTIALS
   * (not 401, so the web app does not treat it as an expired session). Rate limited like auth.
   */
  @Post('delete')
  @HttpCode(204)
  @UseGuards(AuthRateLimitGuard)
  async delete(
    @CurrentUser() user: AuthUser,
    @Body() dto: PasswordDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    if (!(await this.auth.checkPassword(user.id, dto.password, 'delete'))) {
      throw new ApiError('INVALID_CREDENTIALS', 'Wrong password', { status: 403 });
    }
    await this.deletion.deleteAccount(user.id);
    res.clearCookie(REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS);
  }
}
