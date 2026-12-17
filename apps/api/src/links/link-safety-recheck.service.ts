import { Injectable, Logger } from '@nestjs/common';
import { LinksRepository } from '../database/repositories/links.repository';
import { LinkCacheService } from '../redis/link-cache.service';
import { SafeBrowsingClient } from './url-safety/safe-browsing';

/**
 * Settles links saved as 'flagged' because Safe Browsing was unreachable (ARCHITECTURE §6):
 * safe → ok, unsafe → blocked, still no answer → stays flagged for the next run.
 * Call `run()` from a scheduler (BullMQ repeatable job / cron, wired by the worker module).
 */
@Injectable()
export class LinkSafetyRecheckService {
  private readonly logger = new Logger(LinkSafetyRecheckService.name);

  constructor(
    private readonly links: LinksRepository,
    private readonly safeBrowsing: SafeBrowsingClient,
    private readonly cache: LinkCacheService,
  ) {}

  async run(batchSize = 100): Promise<{ checked: number; ok: number; blocked: number }> {
    const pending = await this.links.findSafetyPending(batchSize);
    let ok = 0;
    let blocked = 0;
    for (const link of pending) {
      const verdict = await this.safeBrowsing.check(link.originalUrl);
      if (verdict === 'unavailable') continue;
      const status = verdict === 'safe' ? 'ok' : 'blocked';
      if (await this.links.setSafetyVerdict(link._id, link.originalUrl, status)) {
        if (status === 'ok') ok += 1;
        else blocked += 1;
        await this.cache.invalidate([link.code]);
      }
    }
    if (blocked) this.logger.warn(`Safety re-check blocked ${blocked} link(s)`);
    return { checked: pending.length, ok, blocked };
  }
}
