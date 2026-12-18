import { Global, Module } from '@nestjs/common';
import { IpHasher } from './ip-hasher.service';
import { PublicLimits } from './public-limits';
import { RateLimiterService } from './rate-limiter.service';
import { AuthRateLimitGuard } from './auth-rate-limit.guard';

@Global()
@Module({
  providers: [RateLimiterService, IpHasher, AuthRateLimitGuard, PublicLimits],
  exports: [RateLimiterService, IpHasher, AuthRateLimitGuard, PublicLimits],
})
export class RateLimitModule {}
