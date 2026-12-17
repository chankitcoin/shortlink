import '../mongoose.config';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';
import { ownerScopePlugin } from '../owner-scope.plugin';
import { CLICK_RAW_RETENTION_SECONDS } from '../constants';

export type DeviceType = 'desktop' | 'mobile' | 'tablet' | 'bot' | 'other';

@Schema({ _id: false })
export class ClickMeta {
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  linkId!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  userId!: Types.ObjectId;
}
export const ClickMetaSchema = SchemaFactory.createForClass(ClickMeta);

export type ClickDocument = HydratedDocument<Click>;

/**
 * Raw click events. Time series collection, raw data kept 90 days,
 * long-term numbers live in linkDailyStats.
 */
@Schema({
  collection: 'clicks',
  versionKey: false,
  timeseries: { timeField: 'timestamp', metaField: 'meta', granularity: 'seconds' },
  expireAfterSeconds: CLICK_RAW_RETENTION_SECONDS,
  autoCreate: true,
})
export class Click {
  @Prop({ required: true })
  timestamp!: Date;

  @Prop({ type: ClickMetaSchema, required: true })
  meta!: ClickMeta;

  /** HMAC-SHA256(ip, IP_HASH_SECRET), never the raw IP. */
  @Prop()
  ipHash?: string;

  /** ISO 3166-1 alpha-2, or 'ZZ' when unknown. */
  @Prop({ maxlength: 2 })
  country?: string;

  @Prop({ type: String, enum: ['desktop', 'mobile', 'tablet', 'bot', 'other'] })
  device?: DeviceType;

  @Prop({ maxlength: 50 })
  browser?: string;

  /** Referrer host only (e.g. 'facebook.com'), or 'direct'. */
  @Prop({ maxlength: 255 })
  referrer?: string;
}

export const ClickSchema = SchemaFactory.createForClass(Click);
// Secondary indexes on the metaField for the dashboard aggregations.
ClickSchema.index({ 'meta.userId': 1, timestamp: -1 });
ClickSchema.index({ 'meta.linkId': 1, timestamp: -1 });
ClickSchema.plugin(ownerScopePlugin, { ownerPath: 'meta.userId' });
