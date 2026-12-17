import '../mongoose.config';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type EmailVerificationDocument = HydratedDocument<EmailVerification>;

@Schema({ collection: 'emailVerifications', timestamps: { createdAt: true, updatedAt: false } })
export class EmailVerification {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({ required: true })
  tokenHash!: string;

  /** Set to now + EMAIL_VERIFICATION_TTL_SECONDS (24 h) when created. */
  @Prop({ required: true })
  expiresAt!: Date;

  createdAt!: Date;
}

export const EmailVerificationSchema = SchemaFactory.createForClass(EmailVerification);
EmailVerificationSchema.index({ tokenHash: 1 }, { unique: true });
EmailVerificationSchema.index({ userId: 1 });
EmailVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
