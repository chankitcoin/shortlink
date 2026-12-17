import '../mongoose.config';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type RefreshTokenDocument = HydratedDocument<RefreshToken>;

@Schema({ collection: 'refreshTokens', timestamps: true })
export class RefreshToken {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  /** HMAC/SHA-256 of the opaque token. The raw token is only ever in the cookie. */
  @Prop({ required: true })
  tokenHash!: string;

  /**
   * All tokens created by rotation from one login share a familyId.
   * Reuse of a revoked token revokes the whole family (ARCHITECTURE §4).
   */
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  familyId!: Types.ObjectId;

  @Prop({ required: true })
  expiresAt!: Date;

  /** Set when the token stops working for a normal rotation (rotated, logged out, family revoked). */
  @Prop({ type: Date, default: null })
  revokedAt!: Date | null;

  /** When this token was exchanged for its successor. Starts the reuse grace window. */
  @Prop({ type: Date, default: null })
  rotatedAt!: Date | null;

  /** Tokens issued from this one inside the grace window (atomic $inc, capped). */
  @Prop({ type: Number, default: 0 })
  graceIssues!: number;

  /**
   * Set on every token of the family by logout, reuse detection or a password reset.
   * Once set, no token of the family works again, grace window included.
   */
  @Prop({ type: Date, default: null })
  familyRevokedAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const RefreshTokenSchema = SchemaFactory.createForClass(RefreshToken);
RefreshTokenSchema.index({ userId: 1 });
RefreshTokenSchema.index({ tokenHash: 1 }, { unique: true });
RefreshTokenSchema.index({ familyId: 1 });
// TTL: the document is removed once expiresAt has passed.
RefreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
