import '../mongoose.config';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';
import { ownerScopePlugin } from '../owner-scope.plugin';
import { ALIAS_REGEX, isReservedAlias, MAX_URL_LENGTH } from '@shortlink/shared';

export type LinkStatus = 'ok' | 'flagged' | 'blocked';
export type LinkDocument = HydratedDocument<Link>;

@Schema({ collection: 'links', timestamps: true })
export class Link {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true, immutable: true })
  userId!: Types.ObjectId;

  /**
   * Random base36 (7 chars) or a custom alias. Always lower-case (ARCHITECTURE §9.3).
   * Unique across ALL links including soft-deleted ones, so a deleted code is never reused.
   */
  @Prop({
    required: true,
    trim: true,
    lowercase: true,
    immutable: true,
    validate: [
      { validator: (v: string) => ALIAS_REGEX.test(v), message: 'invalid code format' },
      { validator: (v: string) => !isReservedAlias(v), message: 'code is reserved' },
    ],
  })
  code!: string;

  @Prop({
    required: true,
    maxlength: MAX_URL_LENGTH,
    validate: {
      validator: (v: string) => /^https?:\/\//i.test(v),
      message: 'only http/https URLs',
    },
  })
  originalUrl!: string;

  @Prop({ trim: true, maxlength: 200, default: '' })
  title!: string;

  @Prop({ default: true })
  isActive!: boolean;

  @Prop({ type: String, enum: ['ok', 'flagged', 'blocked'], default: 'ok' })
  status!: LinkStatus;

  @Prop({ default: 0, min: 0 })
  clickCount!: number;

  /**
   * Safe Browsing could not be reached when the URL was set, so `status` is 'flagged' until the
   * re-check job (LinkSafetyRecheckService) gets an answer (ARCHITECTURE §6).
   */
  @Prop({ default: false })
  safetyCheckPending!: boolean;

  /** Nice-to-have: link expiry. Not a TTL index, expired links stay for the owner to see. */
  @Prop({ type: Date, default: null })
  expiresAt!: Date | null;

  /** Soft delete (ARCHITECTURE §9.4): redirect answers 404, the code stays taken. */
  @Prop({ type: Date, default: null })
  deletedAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const LinkSchema = SchemaFactory.createForClass(Link);
LinkSchema.index({ code: 1 }, { unique: true });
LinkSchema.index({ userId: 1, deletedAt: 1, createdAt: -1 });
// Same order as the links list ({ createdAt, _id }, both ways), so a page needs no in-memory sort.
// The index above is a prefix of this one and can go once its removal is approved.
LinkSchema.index({ userId: 1, deletedAt: 1, createdAt: -1, _id: -1 });
LinkSchema.index(
  { safetyCheckPending: 1 },
  { partialFilterExpression: { safetyCheckPending: true }, name: 'links_safety_pending' },
);
LinkSchema.plugin(ownerScopePlugin, { ownerPath: 'userId' });
