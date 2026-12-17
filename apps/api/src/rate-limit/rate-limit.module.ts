import { Global, Module } from '@nestjs/common';
import { IpHasher } from './ip-hasher.service';
import { RateLimiterService } from './rate-limiter.service';
import { AuthRateLimitGuard } from './auth-rate-limit.guard';

@Global()
@Module({
  providers: [RateLimiterService, IpHasher, AuthRateLimitGuard],
  exports: [RateLimiterService, IpHasher, AuthRateLimitGuard],
})
export class RateLimitModule {}
