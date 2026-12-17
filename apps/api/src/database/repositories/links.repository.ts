import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { normalizeCode } from '@shortlink/shared';
import { OwnedRepository, OwnerId } from '../owned.repository';
import { trusted } from '../mongoose.config';
import { systemScope } from '../owner-scope.plugin';
import { Link } from '../schemas/link.schema';

@Injectable()
export class LinksRepository extends OwnedRepository<Link> {
  protected override readonly softDeletePath = 'deletedAt';

  constructor(@InjectModel(Link.name) model: Model<Link>) {
    super(model);
  }

  /** Owner's links, optional full-text search and status filter, newest first. */
  async list(userId: OwnerId, opts: { q?: string; status?: string; page: number; limit: number }) {
    const filter: Record<string, unknown> = {};
    if (opts.q) filter.$text = trusted({ $search: String(opts.q) });
    if (opts.status) filter.status = String(opts.status);
    const [items, total] = await Promise.all([
      this.find(userId, filter, {
        sort: { createdAt: -1 },
        skip: (opts.page - 1) * opts.limit,
        limit: opts.limit,
      }),
      this.count(userId, filter),
    ]);
    return { items, total, page: opts.page };
  }

  /**
   * Cross-user lookup for the redirect handler only. Case-insensitive (code is lower-cased).
   * Soft-deleted links are not returned, so the caller answers 404.
   */
  findForRedirect(code: string): Promise<Link | null> {
    return systemScope(this.model.findOne({ code: normalizeCode(String(code)), deletedAt: null }))
      .lean<Link>()
      .exec();
  }

  /** Every code the user ever owned, soft-deleted links included (account deletion → retiredCodes). */
  async allCodesForUser(userId: OwnerId): Promise<string[]> {
    const rows = await this.model
      .find({ userId: this.ownerId(userId) }, { code: 1, _id: 0 })
      .lean<{ code: string }[]>()
      .exec();
    return rows.map((r) => r.code);
  }

  /** True when the code was ever used, deleted links included (no reuse, ARCHITECTURE §9.4). */
  async codeExists(code: string): Promise<boolean> {
    const hit = await systemScope(this.model.exists({ code: normalizeCode(String(code)) }));
    return hit !== null;
  }
}
