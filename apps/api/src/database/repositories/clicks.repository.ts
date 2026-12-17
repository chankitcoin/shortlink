import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { OwnedRepository } from '../owned.repository';
import { Click } from '../schemas/click.schema';

/** Read side for dashboards. Writes come from the click worker (systemScope insertMany). */
@Injectable()
export class ClicksRepository extends OwnedRepository<Click> {
  protected override readonly ownerPath = 'meta.userId';

  constructor(@InjectModel(Click.name) model: Model<Click>) {
    super(model);
  }
}
