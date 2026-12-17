import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { OwnedRepository } from '../owned.repository';
import { LinkDailyStat } from '../schemas/link-daily-stat.schema';

@Injectable()
export class LinkDailyStatsRepository extends OwnedRepository<LinkDailyStat> {
  constructor(@InjectModel(LinkDailyStat.name) model: Model<LinkDailyStat>) {
    super(model);
  }
}
