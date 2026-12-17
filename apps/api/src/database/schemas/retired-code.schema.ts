import '../mongoose.config';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RetiredCodeDocument = HydratedDocument<RetiredCode>;

/**
 * Codes of deleted accounts (ARCHITECTURE §10.3). No owner and no personal data, only the code,
 * so a short link can never be taken over after its owner leaves. New links must check that the
 * code is free in both `links` and `retiredCodes`.
 */
@Schema({ collection: 'retiredCodes', timestamps: false, versionKey: false })
export class RetiredCode {
  @Prop({ required: true, lowercase: true, trim: true, maxlength: 32 })
  code!: string;

  @Prop({ required: true, default: () => new Date() })
  retiredAt!: Date;
}

export const RetiredCodeSchema = SchemaFactory.createForClass(RetiredCode);
RetiredCodeSchema.index({ code: 1 }, { unique: true });
