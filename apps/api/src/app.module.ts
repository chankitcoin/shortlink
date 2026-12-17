import { DynamicModule, Module } from '@nestjs/common';
import { AppConfig } from './config/app-config';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { RedisModule } from './redis/redis.module';
import { RateLimitModule } from './rate-limit/rate-limit.module';
import { CaptchaModule } from './captcha/captcha';
import { MailModule } from './mail/mail.service';
import { AuthModule } from './auth/auth.module';
import { LinksModule } from './links/links.module';
import { RedirectModule } from './redirect/redirect.module';
import { HealthModule } from './health/health.module';
import { JobsModule } from './jobs/jobs.module';
import { StatsModule } from './stats/stats.module';

@Module({})
export class AppModule {
  /** `config` is for tests; the app reads process.env. */
  static forRoot(config?: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        DatabaseModule,
        RedisModule,
        RateLimitModule,
        CaptchaModule,
        MailModule,
        AuthModule,
        LinksModule,
        RedirectModule,
        HealthModule,
        StatsModule,
        JobsModule,
      ],
    };
  }
}
