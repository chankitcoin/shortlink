import { Injectable, Inject } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { IpHasher } from './ip-hasher.service';
import { RateLimiterService } from './rate-limiter.service';

/** Per IP (IPv6: per /64), only with PUBLIC_WITHOUT_KEYS, on top of the normal limits. */
export const PUBLIC_LIMITS = {
  register: [
    { window: 'h', limit: 3, windowSeconds: 3600 },
    { window: 'd', limit: 10, windowSeconds: 86_400 },
  ],
  link: [
    { window: 'h', limit: 20, windowSeconds: 3600 },
    { window: 'd', limit: 50, windowSeconds: 86_400 },
  ],
} as const;

/**
 * Without CAPTCHA a bot can make many accounts, and the link quota is per account: these limits
 * hold for all accounts behind one IP together. Fail-closed like the others (Redis down → 503).
 */
@Injectable()
export class PublicLimits {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly limiter: RateLimiterService,
    private readonly ipHasher: IpHasher,
  ) {}

  async consume(action: keyof typeof PUBLIC_LIMITS, ip: string): Promise<void> {
    if (!this.config.publicWithoutKeys) return;
    const client = this.ipHasher.hashNetwork(ip);
    for (const { window, limit, windowSeconds } of PUBLIC_LIMITS[action]) {
      await this.limiter.consume(`rl:ip-${action}:${window}:${client}`, limit, windowSeconds);
    }
  }
}
