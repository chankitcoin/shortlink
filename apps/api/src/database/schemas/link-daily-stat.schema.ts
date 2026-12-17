import '../mongoose.config';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';
import { ownerScopePlugin } from '../owner-scope.plugin';

@Schema({ _id: false })
export class Breakdown {
  @Prop({ required: true, maxlength: 255 })
  key!: string;

  @Prop({ required: true, min: 0 })
  count!: number;
}
export const BreakdownSchema = SchemaFactory.createForClass(Breakdown);

export type LinkDailyStatDocument = HydratedDocument<LinkDailyStat>;

/** Permanent per-link, per-day rollup written by the nightly job. */
@Schema({ collection: 'linkDailyStats', timestamps: true })
export class LinkDailyStat {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Link', required: true })
  linkId!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  /**
   * Start of the day in Asia/Bangkok, stored as a UTC instant
   * (e.g. 2026-12-17 -> 2026-12-16T17:00:00Z). Same value `$dateTrunc` returns with timezone.
   */
  @Prop({ required: true })
  date!: Date;

  @Prop({ required: true, default: 0, min: 0 })
  total!: number;

  @Prop({ type: [BreakdownSchema], default: [] })
  byCountry!: Breakdown[];

  @Prop({ type: [BreakdownSchema], default: [] })
  byDevice!: Breakdown[];

  @Prop({ type: [BreakdownSchema], default: [] })
  byBrowser!: Breakdown[];

  /** Referrer hosts contain dots, which Mongo/Mongoose map keys do not allow, hence the array shape. */
  @Prop({ type: [BreakdownSchema], default: [] })
  byReferrer!: Breakdown[];

  createdAt!: Date;
  updatedAt!: Date;
}

export const LinkDailyStatSchema = SchemaFactory.createForClass(LinkDailyStat);
LinkDailyStatSchema.index({ linkId: 1, date: 1 }, { unique: true });
LinkDailyStatSchema.index({ userId: 1, date: 1 });
LinkDailyStatSchema.plugin(ownerScopePlugin, { ownerPath: 'userId' });
