import { Inject, Injectable, Logger, Module, Global } from '@nestjs/common';
import { ApiError } from '../common/api-error';
import { APP_CONFIG, AppConfig } from '../config/app-config';

/** Swap this provider in tests (`overrideProvider(CaptchaVerifier)`); no test ever calls Cloudflare. */
export abstract class CaptchaVerifier {
  /** Resolves true/false; throws ApiError SERVICE_UNAVAILABLE when the provider cannot be reached. */
  abstract verify(token: string, ip: string): Promise<boolean>;
}

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

@Injectable()
export class TurnstileVerifier extends CaptchaVerifier {
  private readonly logger = new Logger('Turnstile');

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    super();
  }

  async verify(token: string, ip: string): Promise<boolean> {
    if (!token || token.length > 2048) return false;
    try {
      const res = await fetch(SITEVERIFY, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          secret: this.config.turnstileSecret,
          response: token,
          remoteip: ip,
        }),
        signal: AbortSignal.timeout(5000),
      });
      const data = (await res.json()) as { success?: boolean };
      return data.success === true;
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
