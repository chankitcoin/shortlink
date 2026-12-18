import { Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../config/app-config';

/** 'unavailable' = no answer (timeout, 5xx, quota). The link is saved as status=flagged. */
export type SafetyVerdict = 'safe' | 'unsafe' | 'unavailable';

/** Google Safe Browsing behind an interface so dev/test never call Google (ARCHITECTURE §6). */
export abstract class SafeBrowsingClient {
  abstract check(url: string): Promise<SafetyVerdict>;
}

/**
 * Dev/test without SAFE_BROWSING_API_KEY, LOCAL_ONLY_MODE or PUBLIC_WITHOUT_KEYS: every URL counts as safe.
 * Otherwise production refuses to boot without a key.
 */
export class NoopSafeBrowsingClient extends SafeBrowsingClient {
  async check(): Promise<SafetyVerdict> {
    return 'safe';
  }
}

export const SAFE_BROWSING_TIMEOUT_MS = 3000;
const ENDPOINT = 'https://safebrowsing.googleapis.com/v4/threatMatches:find';

/** Lookup API v4 `threatMatches:find`. The key goes in the query string, so the URL is never logged. */
export class GoogleSafeBrowsingClient extends SafeBrowsingClient {
  private readonly logger = new Logger(GoogleSafeBrowsingClient.name);

  constructor(private readonly apiKey: string) {
    super();
  }

  async check(url: string): Promise<SafetyVerdict> {
    try {
      const res = await fetch(`${ENDPOINT}?key=${encodeURIComponent(this.apiKey)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(SAFE_BROWSING_TIMEOUT_MS),
        body: JSON.stringify({
          client: { clientId: 'shortlink', clientVersion: '1.0.0' },
          threatInfo: {
            threatTypes: [
              'MALWARE',
              'SOCIAL_ENGINEERING',
              'UNWANTED_SOFTWARE',
              'POTENTIALLY_HARMFUL_APPLICATION',
            ],
            platformTypes: ['ANY_PLATFORM'],
            threatEntryTypes: ['URL'],
            threatEntries: [{ url }],
          },
        }),
      });
      if (!res.ok) {
        this.logger.warn(`Safe Browsing answered HTTP ${res.status}`);
        return 'unavailable';
      }
      const body = (await res.json()) as { matches?: unknown[] };
      return Array.isArray(body.matches) && body.matches.length > 0 ? 'unsafe' : 'safe';
    } catch (err) {
      this.logger.warn(`Safe Browsing unreachable: ${(err as Error).name}`);
      return 'unavailable';
    }
  }
}

export const safeBrowsingProvider = {
  provide: SafeBrowsingClient,
  inject: [APP_CONFIG],
  useFactory: (config: AppConfig): SafeBrowsingClient =>
    config.safeBrowsingApiKey
      ? new GoogleSafeBrowsingClient(config.safeBrowsingApiKey)
      : new NoopSafeBrowsingClient(),
};
