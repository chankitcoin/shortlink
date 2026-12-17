import '../mongoose.config';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type BlockedDomainDocument = HydratedDocument<BlockedDomain>;

@Schema({ collection: 'blockedDomains', timestamps: { createdAt: true, updatedAt: false } })
export class BlockedDomain {
  /** Lower-case host without port, e.g. 'evil.example'. Subdomains are matched by the checker. */
  @Prop({ required: true, lowercase: true, trim: true, maxlength: 253 })
  domain!: string;

  @Prop({ trim: true, maxlength: 500, default: '' })
  reason!: string;

  createdAt!: Date;
}

export const BlockedDomainSchema = SchemaFactory.createForClass(BlockedDomain);
BlockedDomainSchema.index({ domain: 1 }, { unique: true });
