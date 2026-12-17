import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { hmacSha256 } from '../common/crypto';

/** IPs are only stored or used as keys as HMAC-SHA256 with IP_HASH_SECRET (ARCHITECTURE §6). */
@Injectable()
export class IpHasher {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  hash(ip: string): string {
    return hmacSha256(this.config.ipHashSecret, ip).slice(0, 32);
  }
}
