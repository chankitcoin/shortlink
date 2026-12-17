import './mongoose.config';
import {
  FilterQuery,
  Model,
  PipelineStage,
  ProjectionType,
  SortOrder,
  Types,
  UpdateQuery,
} from 'mongoose';

export class OwnershipViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OwnershipViolationError';
  }
}

export interface FindOptions {
  sort?: Record<string, SortOrder | { $meta: 'textScore' }>;
  skip?: number;
  limit?: number;
  projection?: ProjectionType<unknown>;
}

export type OwnerId = string | Types.ObjectId;
type Plain = Record<string, unknown>;

const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

/**
 * Base repository for collections owned by a user (ARCHITECTURE §6).
 *
 * - Every method takes the caller's `userId` (from the JWT, never from client input)
 *   and adds it to the filter itself. There is no method that queries without it.
 * - A filter may not contain the owner path, so a client value can never override it.
 * - Updates are applied with `$set` on plain top-level fields only: no operators,
 *   no dotted paths, no `_id`, no owner field.
 * - `findById` always becomes `findOne({ _id, userId })`. A malformed id is "not found".
 * - With `softDeletePath`, soft-deleted documents are invisible and `deleteById` only marks them.
 *
 * Cross-user work (redirect by code, click worker, nightly job, admin) does not use this class;
 * it calls the model wrapped in `systemScope()`.
 */
export abstract class OwnedRepository<T> {
  /** Path of the owner id in the document, e.g. 'userId' or 'meta.userId'. */
  protected readonly ownerPath: string = 'userId';
  /** Set to e.g. 'deletedAt' to enable soft delete. */
  protected readonly softDeletePath: string | null = null;

  protected constructor(protected readonly model: Model<T>) {}

  protected ownerId(userId: OwnerId): Types.ObjectId {
    if (userId instanceof Types.ObjectId) return userId;
    if (typeof userId !== 'string' || !OBJECT_ID_HEX.test(userId)) {
      throw new OwnershipViolationError('invalid userId');
    }
    return new Types.ObjectId(userId);
  }

  protected scope(userId: OwnerId, filter: Plain = {}): FilterQuery<T> {
    const root = this.ownerPath.split('.')[0] as string;
    for (const key of Object.keys(filter)) {
      // The owner path, anything under it, or its parent object as a whole. Sibling paths such as
      // `meta.linkId` (next to `meta.userId`) are allowed: the owner is still added below.
      if (key === root || key === this.ownerPath || key.startsWith(`${this.ownerPath}.`)) {
        throw new OwnershipViolationError(
          `filter may not set "${key}"; the owner comes from the token`,
        );
      }
    }
    const scoped: Plain = { ...filter, [this.ownerPath]: this.ownerId(userId) };
    if (this.softDeletePath) scoped[this.softDeletePath] = null;
    return scoped as FilterQuery<T>;
  }

  protected static parseId(id: unknown): Types.ObjectId | null {
    if (id instanceof Types.ObjectId) return id;
    if (typeof id === 'string' && OBJECT_ID_HEX.test(id)) return new Types.ObjectId(id);
    return null;
  }

  protected cleanUpdate(update: Plain): Plain {
    const root = this.ownerPath.split('.')[0];
    const out: Plain = {};
    for (const [key, value] of Object.entries(update)) {
      if (key.startsWith('$') || key.includes('.')) {
        throw new OwnershipViolationError(`update key "${key}" is not allowed`);
      }
      if (key === '_id' || key === root || key === this.softDeletePath) continue;
      if (value !== undefined) out[key] = value;
    }
    return out;
  }

  find(userId: OwnerId, filter: Plain = {}, options: FindOptions = {}): Promise<T[]> {
    const q = this.model.find(this.scope(userId, filter), options.projection);
    if (options.sort) q.sort(options.sort as Record<string, SortOrder>);
    if (options.skip) q.skip(options.skip);
    if (options.limit) q.limit(options.limit);
    return q.lean<T[]>().exec();
  }

  findOne(userId: OwnerId, filter: Plain = {}): Promise<T | null> {
    return this.model.findOne(this.scope(userId, filter)).lean<T>().exec();
  }

  async findById(userId: OwnerId, id: unknown): Promise<T | null> {
    const _id = OwnedRepository.parseId(id);
    return _id ? this.findOne(userId, { _id }) : null;
  }

  count(userId: OwnerId, filter: Plain = {}): Promise<number> {
    return this.model.countDocuments(this.scope(userId, filter)).exec();
  }

  async create(userId: OwnerId, data: Partial<T>): Promise<T> {
    const doc = new this.model(this.cleanUpdate(data as Plain));
    doc.set(this.ownerPath, this.ownerId(userId));
    await doc.save();
    return doc.toObject() as T;
  }

  async updateById(userId: OwnerId, id: unknown, update: Partial<T>): Promise<T | null> {
    const _id = OwnedRepository.parseId(id);
    if (!_id) return null;
    const $set = this.cleanUpdate(update as Plain);
    return this.model
      .findOneAndUpdate(this.scope(userId, { _id }), { $set } as UpdateQuery<T>, {
        returnDocument: 'after',
        runValidators: true,
      })
      .lean<T>()
      .exec();
  }

  /** Soft delete when `softDeletePath` is set, otherwise a real delete. */
  async deleteById(userId: OwnerId, id: unknown): Promise<boolean> {
    const _id = OwnedRepository.parseId(id);
    if (!_id) return false;
    if (this.softDeletePath) {
      const res = await this.model
        .updateOne(this.scope(userId, { _id }), {
          $set: { [this.softDeletePath]: new Date() },
        } as UpdateQuery<T>)
        .exec();
      return res.modifiedCount === 1;
    }
    const res = await this.model.deleteOne(this.scope(userId, { _id })).exec();
    return res.deletedCount === 1;
  }

  /** Account deletion (DELETE /me): permanently remove every document of this user, soft-deleted ones included. */
  async purgeAllForUser(userId: OwnerId): Promise<number> {
    const res = await this.model
      .deleteMany({ [this.ownerPath]: this.ownerId(userId) } as FilterQuery<T>)
      .exec();
    return res.deletedCount;
  }

  /** Aggregation that always starts with `$match` on the owner. */
  aggregate<R = unknown>(
    userId: OwnerId,
    pipeline: PipelineStage[],
    match: Plain = {},
  ): Promise<R[]> {
    return this.model
      .aggregate<R>([{ $match: this.scope(userId, match) } as PipelineStage, ...pipeline])
      .exec();
  }
}
