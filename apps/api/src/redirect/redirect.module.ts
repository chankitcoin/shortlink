import { Module } from '@nestjs/common';
import { ClicksModule } from '../clicks/clicks.module';
import { LinkResolver } from './link-resolver.service';
import { RedirectController } from './redirect.controller';
import { RedirectRateLimiter } from './redirect-rate-limit';

/** Needs DatabaseModule, RedisModule, ConfigModule and RateLimitModule (all global) in the app. */
@Module({
  imports: [ClicksModule],
  controllers: [RedirectController],
  providers: [LinkResolver, RedirectRateLimiter],
})
export class RedirectModule {}
