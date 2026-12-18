import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { clientNetwork } from '../common/client-network';
import { hmacSha256 } from '../common/crypto';

/** IPs are only stored or used as keys as HMAC-SHA256 with IP_HASH_SECRET (ARCHITECTURE §6). */
@Injectable()
export class IpHasher {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  hash(ip: string): string {
    return hmacSha256(this.config.ipHashSecret, ip).slice(0, 32);
  }

  /** Same for every address of one IPv6 /64, so rotating addresses does not make a new client. */
  hashNetwork(ip: string): string {
    return this.hash(clientNetwork(ip));
  }
}
