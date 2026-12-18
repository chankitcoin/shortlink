import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  EmailVerification,
  PasswordReset,
  RefreshToken,
  RetiredCode,
  User,
} from '../database/schemas';
import { LinksRepository } from '../database/repositories/links.repository';
import { ClicksRepository } from '../database/repositories/clicks.repository';
import { LinkDailyStatsRepository } from '../database/repositories/link-daily-stats.repository';
import { LinkCacheService } from '../redis/link-cache.service';

/**
 * POST /me/delete (ARCHITECTURE §10.3–4). Order matters, so a crash half-way never frees a code:
 * 1. copy every code (deleted links too) into retiredCodes, 2. drop redirect cache entries,
 * 3. delete links, clicks, daily stats, tokens and finally the user.
 * 4. repeat 1-3 for whatever a request that was already running wrote meanwhile. Requests that
 *    finish even later see that the user is gone (`keepIfOwnerExists`) and clean up themselves.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(RefreshToken.name) private readonly refreshTokens: Model<RefreshToken>,
    @InjectModel(PasswordReset.name) private readonly resets: Model<PasswordReset>,
    @InjectModel(EmailVerification.name)
    private readonly verifications: Model<EmailVerification>,
    @InjectModel(RetiredCode.name) private readonly retiredCodes: Model<RetiredCode>,
    private readonly links: LinksRepository,
    private readonly clicks: ClicksRepository,
    private readonly dailyStats: LinkDailyStatsRepository,
    private readonly linkCache: LinkCacheService,
  ) {}

  async deleteAccount(userId: string): Promise<void> {
    const uid = new Types.ObjectId(userId);
    const codes = await this.purge(uid);
    await this.users.deleteOne({ _id: uid }).exec();
    codes.push(...(await this.purge(uid)));
    this.logger.log(`Account deleted; ${codes.length} code(s) retired`);
  }

  /**
   * Call after writing a document for `userId`: true when the account still exists. Otherwise
   * everything written for it since the deletion is removed and the codes are retired.
   */
  async keepIfOwnerExists(userId: string): Promise<boolean> {
    const uid = new Types.ObjectId(userId);
    if (await this.users.exists({ _id: uid }).exec()) return true;
    await this.purge(uid);
    return false;
  }

  private async purge(uid: Types.ObjectId): Promise<string[]> {
    const codes = await this.links.allCodesForUser(uid);
    await this.retire(codes);
    await this.linkCache.invalidate(codes);

    await this.links.purgeAllForUser(uid);
    await this.clicks.purgeAllForUser(uid);
    await this.dailyStats.purgeAllForUser(uid);
    await Promise.all([
      this.refreshTokens.deleteMany({ userId: uid }).exec(),
      this.resets.deleteMany({ userId: uid }).exec(),
      this.verifications.deleteMany({ userId: uid }).exec(),
    ]);
    return codes;
  }

  private async retire(codes: string[]): Promise<void> {
    if (codes.length === 0) return;
    const retiredAt = new Date();
    try {
      await this.retiredCodes.insertMany(
        codes.map((code) => ({ code, retiredAt })),
        { ordered: false },
      );
    } catch (err) {
      // A code already retired (e.g. a retried request) is fine; anything else is not.
      const writeErrors = (err as { writeErrors?: { code?: number; err?: { code?: number } }[] })
        .writeErrors;
      const onlyDuplicates =
        Array.isArray(writeErrors) &&
        writeErrors.length > 0 &&
        writeErrors.every((e) => (e.code ?? e.err?.code) === 11000);
      if (!onlyDuplicates && (err as { code?: number }).code !== 11000) throw err;
    }
  }
}
