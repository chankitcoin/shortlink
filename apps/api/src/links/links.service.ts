import { Inject, Injectable } from '@nestjs/common';
import QRCode from 'qrcode';
import { ALIAS_REGEX, CODE_MAX_RETRIES, isReservedAlias } from '@shortlink/shared';
import { ApiError } from '../common/api-error';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { LinkRow, LinksRepository } from '../database/repositories/links.repository';
import { RetiredCodesRepository } from '../database/repositories/retired-codes.repository';
import { Link } from '../database/schemas/link.schema';
import { AccountDeletionService } from '../me/account-deletion.service';
import { PublicLimits } from '../rate-limit/public-limits';
import { RateLimiterService } from '../rate-limit/rate-limiter.service';
import { LinkCacheService } from '../redis/link-cache.service';
import { randomCode } from './code-generator';
import { CreateLinkDto, ListLinksQuery, UpdateLinkDto } from './dto/link.dto';
import { UrlValidatorService } from './url-safety/url-validator.service';

/**
 * Per-user quota for new URLs (ARCHITECTURE §6): creating a link and PATCHing its originalUrl both count.
 * Fail-closed: Redis down → 503 (§9.8).
 */
export const LINK_CREATE_LIMITS = [
  { bucket: 'link:h', limit: 30, windowSeconds: 3600 },
  { bucket: 'link:d', limit: 100, windowSeconds: 86_400 },
] as const;

/** API shape of a link (ARCHITECTURE §5). Internal fields (userId, deletedAt, ...) never leave. */
export interface LinkView {
  id: string;
  code: string;
  shortUrl: string;
  originalUrl: string;
  title: string;
  isActive: boolean;
  status: Link['status'];
  clickCount: number;
  createdAt: Date;
  updatedAt: Date;
}

function isDuplicateKey(err: unknown): boolean {
  return (err as { code?: number })?.code === 11000;
}

/**
 * Every query goes through LinksRepository with the caller's id from the JWT, so another user's
 * link is simply "not found" (404, no existence leak; test plan SEC-IDOR).
 * Every change drops the redirect cache key `link:{code}` (agreed with the redirect module).
 */
@Injectable()
export class LinksService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly links: LinksRepository,
    private readonly retired: RetiredCodesRepository,
    private readonly urls: UrlValidatorService,
    private readonly limiter: RateLimiterService,
    private readonly publicLimits: PublicLimits,
    private readonly cache: LinkCacheService,
    private readonly deletion: AccountDeletionService,
  ) {}

  async create(userId: string, dto: CreateLinkDto, ip: string): Promise<LinkView> {
    await this.consumeUrlQuota(userId, ip);
    const alias = dto.alias === undefined ? null : this.checkAlias(dto.alias);
    const url = await this.urls.check(dto.originalUrl);
    const data: Partial<Link> = {
      originalUrl: url.href,
      title: dto.title ?? '',
      status: url.status,
      safetyCheckPending: url.status === 'flagged',
    };

    let row: LinkRow | null = null;
    if (alias) {
      if (await this.isTaken(alias)) throw this.aliasTaken();
      try {
        row = (await this.links.create(userId, { ...data, code: alias })) as LinkRow;
      } catch (err) {
        if (isDuplicateKey(err)) throw this.aliasTaken();
        throw err;
      }
    } else {
      for (let attempt = 0; attempt < CODE_MAX_RETRIES && !row; attempt += 1) {
        const code = randomCode();
        if (isReservedAlias(code) || (await this.isTaken(code))) continue;
        try {
          row = (await this.links.create(userId, { ...data, code })) as LinkRow;
        } catch (err) {
          if (!isDuplicateKey(err)) throw err;
        }
      }
      if (!row)
        throw new ApiError('SERVICE_UNAVAILABLE', 'Could not allocate a short code, try again');
    }
    if (!(await this.deletion.keepIfOwnerExists(userId))) throw new ApiError('UNAUTHORIZED');
    // The redirect module caches "not found" for a while; a new code must be visible at once.
    await this.cache.invalidate([row.code]);
    return this.toView(row);
  }

  async list(userId: string, query: ListLinksQuery) {
    const res = await this.links.list(userId, {
      q: query.q?.trim() || undefined,
      status: query.status,
      isActive: query.isActive,
      page: query.page,
      limit: query.limit,
      sort: query.sort,
    });
    return { items: res.items.map((l) => this.toView(l)), total: res.total, page: res.page };
  }

  async get(userId: string, id: string): Promise<LinkView> {
    return this.toView(await this.find(userId, id));
  }

  async update(userId: string, id: string, dto: UpdateLinkDto, ip: string): Promise<LinkView> {
    if (dto.originalUrl === undefined && dto.title === undefined && dto.isActive === undefined) {
      throw new ApiError('VALIDATION_ERROR', 'Send at least one of originalUrl, title, isActive');
    }
    const current = await this.find(userId, id);
    const update: Partial<Link> = {};
    if (dto.title !== undefined) update.title = dto.title;
    if (dto.isActive !== undefined) update.isActive = dto.isActive;
    if (dto.originalUrl !== undefined) {
      // A new URL costs the same DNS + Safe Browsing work as a new link, so it shares that quota.
      await this.consumeUrlQuota(userId, ip);
      const url = await this.urls.check(dto.originalUrl);
      update.originalUrl = url.href;
      update.status = url.status;
      update.safetyCheckPending = url.status === 'flagged';
    }
    const row = await this.links.updateKeepingBlock(userId, current._id, update);
    if (!row) throw new ApiError('NOT_FOUND');
    await this.cache.invalidate([row.code]);
    return this.toView(row);
  }

  /** Soft delete: the code stays taken forever (ARCHITECTURE §9.4). */
  async remove(userId: string, id: string): Promise<void> {
    const current = await this.find(userId, id);
    if (!(await this.links.deleteById(userId, current._id))) throw new ApiError('NOT_FOUND');
    await this.cache.invalidate([current.code]);
  }

  /** QR of the short URL only (never the title), so the SVG carries no user text. */
  async qr(userId: string, id: string, format: 'png' | 'svg'): Promise<Buffer | string> {
    const link = await this.find(userId, id);
    const opts = { errorCorrectionLevel: 'M' as const, margin: 2 };
    return format === 'svg'
      ? QRCode.toString(this.shortUrl(link.code), { ...opts, type: 'svg' })
      : QRCode.toBuffer(this.shortUrl(link.code), { ...opts, type: 'png', width: 512 });
  }

  toView(l: LinkRow): LinkView {
    return {
      id: String(l._id),
      code: l.code,
      shortUrl: this.shortUrl(l.code),
      originalUrl: l.originalUrl,
      title: l.title,
      isActive: l.isActive,
      status: l.status,
      clickCount: l.clickCount,
      createdAt: l.createdAt,
      updatedAt: l.updatedAt,
    };
  }

  /** 30/hour + 100/day per user for create and PATCH originalUrl together; Redis down → 503. */
  private async consumeUrlQuota(userId: string, ip: string): Promise<void> {
    for (const l of LINK_CREATE_LIMITS) {
      await this.limiter.consume(`rl:${l.bucket}:${userId}`, l.limit, l.windowSeconds);
    }
    await this.publicLimits.consume('link', ip);
  }

  private shortUrl(code: string): string {
    return `${this.config.appUrl}/${code}`;
  }

  private async find(userId: string, id: string): Promise<LinkRow> {
    const row = (await this.links.findById(userId, id)) as LinkRow | null;
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  /** Lower-cased, then format and reserved words (ARCHITECTURE §9.3). */
  private checkAlias(raw: string): string {
    const alias = raw.toLowerCase();
    if (!ALIAS_REGEX.test(alias)) {
      throw new ApiError(
        'VALIDATION_ERROR',
        'alias must be 3-32 characters of a-z, 0-9, - and _, and start and end with a letter or digit',
      );
    }
    if (isReservedAlias(alias)) throw new ApiError('ALIAS_RESERVED', 'This alias is reserved');
    return alias;
  }

  /** Taken = used by any link (deleted included) or retired with a deleted account (§10.3). */
  private async isTaken(code: string): Promise<boolean> {
    return (await this.links.codeExists(code)) || (await this.retired.isRetired(code));
  }

  private aliasTaken(): ApiError {
    return new ApiError('ALIAS_TAKEN', 'This alias is already taken');
  }
}
