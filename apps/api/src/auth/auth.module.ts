import { APP_GUARD } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { AccountDeletionService } from '../me/account-deletion.service';
import { MeController } from '../me/me.controller';
import { AuthController } from './auth.controller';
import { ACCESS_TOKEN_TTL_SECONDS, AuthService } from './auth.service';
import { EmailVerifiedGuard, JwtAuthGuard, SameOriginGuard } from './guards';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [APP_CONFIG],
      useFactory: (c: AppConfig) => ({
        secret: c.jwtAccessSecret,
        signOptions: {
          algorithm: 'HS256',
          expiresIn: ACCESS_TOKEN_TTL_SECONDS,
          issuer: 'shortlink-api',
          audience: 'shortlink',
        },
        verifyOptions: { algorithms: ['HS256'], issuer: 'shortlink-api', audience: 'shortlink' },
      }),
    }),
  ],
  controllers: [AuthController, MeController],
  providers: [
    AuthService,
    AccountDeletionService,
    JwtAuthGuard,
    EmailVerifiedGuard,
    SameOriginGuard,
    { provide: APP_GUARD, useClass: SameOriginGuard },
  ],
  exports: [AccountDeletionService, AuthService, JwtAuthGuard, EmailVerifiedGuard, JwtModule],
})
export class AuthModule {}
