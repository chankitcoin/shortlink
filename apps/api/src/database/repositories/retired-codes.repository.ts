import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { normalizeCode } from '@shortlink/shared';
import { RetiredCode } from '../schemas/retired-code.schema';

/** Codes of deleted accounts (ARCHITECTURE §10.3). No owner, no personal data. */
@Injectable()
export class RetiredCodesRepository {
  constructor(@InjectModel(RetiredCode.name) private readonly model: Model<RetiredCode>) {}

  async isRetired(code: string): Promise<boolean> {
    return (await this.model.exists({ code: normalizeCode(String(code)) })) !== null;
  }
}
