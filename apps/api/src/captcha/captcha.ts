import { Inject, Injectable, Logger, Module, Global } from '@nestjs/common';
import type { CaptchaAction } from '@shortlink/shared';
import { ApiError } from '../common/api-error';
import { APP_CONFIG, AppConfig, TURNSTILE_TEST_SECRETS } from '../config/app-config';

/** Swap this provider in tests (`overrideProvider(CaptchaVerifier)`); no test ever calls Cloudflare. */
export abstract class CaptchaVerifier {
  /**
   * True only for a fresh token solved on our own site for this form (`action`).
   * Throws ApiError SERVICE_UNAVAILABLE when the provider cannot be reached.
   */
  abstract verify(token: string, ip: string, action: CaptchaAction): Promise<boolean>;
}

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

@Injectable()
export class TurnstileVerifier extends CaptchaVerifier {
  private readonly logger = new Logger('Turnstile');

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    super();
  }

  async verify(token: string, ip: string, action: CaptchaAction): Promise<boolean> {
    if (!token || token.length > 2048) return false;
    const secret = this.config.turnstileSecret;
    // Only two explicit modes run without a secret: local-only and PUBLIC_WITHOUT_KEYS.
    if (secret === null) return this.config.localOnly || this.config.publicWithoutKeys;
    try {
      const res = await fetch(SITEVERIFY, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          secret,
          response: token,
          remoteip: ip,
        }),
        signal: AbortSignal.timeout(5000),
      });
      const data = (await res.json()) as {
        success?: boolean;
        hostname?: string;
        action?: string;
      };
      if (data.success !== true) return false;
      // Test keys answer with Cloudflare's own hostname. Production refuses to start with them.
      if (TURNSTILE_TEST_SECRETS.includes(secret)) return true;
      if (data.hostname === this.config.shortHost && data.action === action) return true;
      // Also what a wrong APP_URL or an old web build looks like, so say it in the log.
      this.logger.warn(
        `Token refused: solved for ${JSON.stringify([data.hostname, data.action])}, ` +
          `expected ${JSON.stringify([this.config.shortHost, action])}`,
      );
      return false;
    } catch (err) {
      this.logger.warn(`Turnstile unreachable: ${(err as Error).message}`);
      throw new ApiError('SERVICE_UNAVAILABLE');
    }
  }
}

@Global()
@Module({
  providers: [{ provide: CaptchaVerifier, useClass: TurnstileVerifier }],
  exports: [CaptchaVerifier],
})
export class CaptchaModule {}
