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

  @Prop({ type: Date, default: null })
  revokedAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const RefreshTokenSchema = SchemaFactory.createForClass(RefreshToken);
RefreshTokenSchema.index({ userId: 1 });
RefreshTokenSchema.index({ tokenHash: 1 }, { unique: true });
RefreshTokenSchema.index({ familyId: 1 });
// TTL: the document is removed once expiresAt has passed.
RefreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
