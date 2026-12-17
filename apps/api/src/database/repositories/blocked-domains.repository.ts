import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { BlockedDomain } from '../schemas/blocked-domain.schema';

/** Admin-managed blocklist (no owner). Read by the URL checker through BlockedDomainsService. */
@Injectable()
export class BlockedDomainsRepository {
  constructor(@InjectModel(BlockedDomain.name) private readonly model: Model<BlockedDomain>) {}

  async allDomains(): Promise<string[]> {
    const rows = await this.model
      .find({}, { domain: 1, _id: 0 })
      .lean<{ domain: string }[]>()
      .exec();
    return rows.map((r) => r.domain);
  }
}
