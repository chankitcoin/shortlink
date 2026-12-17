import { Inject, Injectable, Logger } from '@nestjs/common';
import { ApiError } from '../../common/api-error';
import { matchesDomain, normalizeDomain } from '../../common/domain';
import { APP_CONFIG, AppConfig } from '../../config/app-config';
import { BlockedDomainsRepository } from '../../database/repositories/blocked-domains.repository';

export const BLOCKED_DOMAINS_TTL_MS = 60_000;

/**
 * Blocked domains = env URL_BLOCKLIST + the `blockedDomains` collection (ARCHITECTURE §6).
 * The collection is read at most once per TTL per process; a new entry takes effect within ~60 s.
 * Entries are normalised like hosts (case, dots, IDN → punycode) and match subdomains too.
 * If a refresh fails the last list is kept; with no list at all the check fails closed (503).
 */
@Injectable()
export class BlockedDomainsService {
  private readonly logger = new Logger(BlockedDomainsService.name);
  private readonly fromEnv: string[];
  private fromDb: string[] | null = null;
  private loadedAt = 0;
  private inflight: Promise<string[]> | null = null;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly repo: BlockedDomainsRepository,
  ) {
    this.fromEnv = config.urlBlocklist;
  }

  async isBlocked(host: string): Promise<boolean> {
    const h = host.toLowerCase().replace(/\.+$/, '');
    if (this.fromEnv.some((d) => matchesDomain(h, d))) return true;
    return (await this.dbDomains()).some((d) => matchesDomain(h, d));
  }

  /** Drop the cache (tests, or an admin endpoint after an edit). */
  invalidate(): void {
    this.loadedAt = 0;
  }

  protected now(): number {
    return Date.now();
  }

  private async dbDomains(): Promise<string[]> {
    if (this.fromDb && this.now() - this.loadedAt < BLOCKED_DOMAINS_TTL_MS) return this.fromDb;
    this.inflight ??= this.load().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async load(): Promise<string[]> {
    try {
      const raw = await this.repo.allDomains();
      const list: string[] = [];
      for (const entry of raw) {
        const d = normalizeDomain(entry);
        if (d) list.push(d);
        else this.logger.warn(`Ignoring blockedDomains entry that is not a domain: "${entry}"`);
      }
      this.fromDb = [...new Set(list)];
      this.loadedAt = this.now();
      return this.fromDb;
    } catch (err) {
      this.logger.warn(`Could not load blockedDomains: ${(err as Error).message}`);
      if (this.fromDb) return this.fromDb;
      throw new ApiError('SERVICE_UNAVAILABLE', 'Could not check the URL, try again');
    }
  }
}
