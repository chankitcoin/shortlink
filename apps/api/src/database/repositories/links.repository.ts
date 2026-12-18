import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, SortOrder, Types, trusted } from 'mongoose';
import { normalizeCode } from '@shortlink/shared';
import { OwnedRepository, OwnerId } from '../owned.repository';
import { searchFilter } from '../search';
import { systemScope } from '../owner-scope.plugin';
import { Link, LinkStatus } from '../schemas/link.schema';

export const LINK_SORTS = ['-createdAt', 'createdAt', '-clickCount', 'clickCount'] as const;
const SEARCH_FIELDS = ['code', 'title', 'originalUrl'] as const;
export type LinkSort = (typeof LINK_SORTS)[number];
export type LinkRow = Link & { _id: Types.ObjectId };

@Injectable()
export class LinksRepository extends OwnedRepository<Link> {
  protected override readonly softDeletePath = 'deletedAt';

  constructor(@InjectModel(Link.name) model: Model<Link>) {
    super(model);
  }

  /**
   * Owner's links, optional search, status and isActive filters. `_id` breaks ties so pages never
   * overlap. Sorting by createdAt walks { userId, deletedAt, createdAt, _id } (either direction), so
   * a page is read without sorting the owner's whole list. The search has no index of its own: it
   * reads only this owner's links, which the same index selects first.
   */
  async list(
    userId: OwnerId,
    opts: {
      q?: string;
      status?: LinkStatus;
      isActive?: boolean;
      page: number;
      limit: number;
      sort?: LinkSort;
    },
  ) {
    const filter: Record<string, unknown> = {};
    const words = searchFilter(String(opts.q ?? ''), SEARCH_FIELDS);
    if (words.length) filter.$and = words;
    if (opts.status) filter.status = String(opts.status);
    if (typeof opts.isActive === 'boolean') filter.isActive = opts.isActive;
    const sort = opts.sort ?? '-createdAt';
    const dir: SortOrder = sort.startsWith('-') ? -1 : 1;
    const field = sort.replace(/^-/, '');
    const [items, total] = await Promise.all([
      this.find(userId, filter, {
        sort: { [field]: dir, _id: dir },
        skip: (opts.page - 1) * opts.limit,
        limit: opts.limit,
      }) as Promise<LinkRow[]>,
      this.count(userId, filter),
    ]);
    return { items, total, page: opts.page };
  }

  /**
   * Owner's PATCH. A blocked link stays blocked whatever its new URL is; only moderation lifts it.
   * Decided by the filter, not by an earlier read: checking a URL takes seconds and the link may
   * be blocked meanwhile.
   */
  async updateKeepingBlock(
    userId: OwnerId,
    id: Types.ObjectId,
    update: Partial<Link>,
  ): Promise<LinkRow | null> {
    const { status, safetyCheckPending, ...rest } = update;
    if (status !== undefined) {
      const row = await this.model
        .findOneAndUpdate(
          this.scope(userId, { _id: id, status: trusted({ $ne: 'blocked' }) }),
          { $set: this.cleanUpdate({ ...rest, status, safetyCheckPending }) },
          { returnDocument: 'after', runValidators: true },
        )
        .lean<LinkRow>()
        .exec();
      if (row) return row;
    }
    return (await this.updateById(userId, id, rest)) as LinkRow | null;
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

  /** Re-check job only (cross-user): links still waiting for a Safe Browsing answer. */
  findSafetyPending(limit: number): Promise<LinkRow[]> {
    return systemScope(
      this.model
        .find({ safetyCheckPending: true, deletedAt: null })
        .sort({ updatedAt: 1 })
        .limit(limit),
    )
      .lean<LinkRow[]>()
      .exec();
  }

  /**
   * Re-check job only: store the verdict, unless the URL changed meanwhile (`originalUrl` must
   * still be the one that was checked). Returns false when nothing was updated.
   */
  async setSafetyVerdict(
    id: Types.ObjectId,
    checkedUrl: string,
    status: LinkStatus,
  ): Promise<boolean> {
    const res = await systemScope(
      this.model.updateOne(
        { _id: id, originalUrl: checkedUrl, status: 'flagged', safetyCheckPending: true },
        { $set: { status, safetyCheckPending: false } },
      ),
    ).exec();
    return res.modifiedCount === 1;
  }
}
