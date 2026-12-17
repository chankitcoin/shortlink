import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { Model, Types } from 'mongoose';
import * as argon2 from 'argon2';
import { ApiError } from '../common/api-error';
import { hmacSha256, OPAQUE_TOKEN_REGEX, randomToken, sha256 } from '../common/crypto';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import {
  EMAIL_VERIFICATION_TTL_SECONDS,
  PASSWORD_RESET_TTL_SECONDS,
  REFRESH_REUSE_GRACE_MAX,
  REFRESH_REUSE_GRACE_MS,
  REFRESH_TOKEN_TTL_SECONDS,
} from '../database/constants';
import { trusted } from '../database/mongoose.config';
import { EmailVerification, PasswordReset, RefreshToken, User } from '../database/schemas';
import { CaptchaVerifier } from '../captcha/captcha';
import { MailService } from '../mail/mail.service';
import { duplicateSignupMail, passwordResetMail, verifyEmailMail } from '../mail/templates';
import { IpHasher } from '../rate-limit/ip-hasher.service';
import { RateLimiterService } from '../rate-limit/rate-limiter.service';
import { EmailCaptchaDto, LoginDto, RegisterDto, ResetPasswordDto } from './dto/auth.dto';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
/** ARCHITECTURE §4: 5 wrong passwords per email+IP within 15 minutes → temporary lock. */
export const LOGIN_LOCK = { maxFailures: 5, windowSeconds: 15 * 60 } as const;

export interface UserView {
  id: string;
  email: string;
  name: string;
  role: 'user' | 'admin';
  emailVerified: boolean;
  createdAt: string;
}

export interface AccessTokenPayload {
  sub: string;
  typ: 'access';
}

interface Issued {
  accessToken: string;
  refreshToken: string;
}

type UserLean = Pick<User, 'email' | 'name' | 'role' | 'emailVerified' | 'createdAt'> & {
  _id: Types.ObjectId;
};

const ARGON2_OPTIONS = { type: argon2.argon2id } as const;
const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password';

export function toUserView(u: UserLean): UserView {
  return {
    id: u._id.toHexString(),
    email: u.email,
    name: u.name,
    role: u.role,
    emailVerified: u.emailVerified,
    createdAt: u.createdAt.toISOString(),
  };
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private dummyHash?: Promise<string>;

  constructor(
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(RefreshToken.name) private readonly refreshTokens: Model<RefreshToken>,
    @InjectModel(EmailVerification.name)
    private readonly verifications: Model<EmailVerification>,
    @InjectModel(PasswordReset.name) private readonly resets: Model<PasswordReset>,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly jwt: JwtService,
    private readonly captcha: CaptchaVerifier,
    private readonly mail: MailService,
    private readonly limiter: RateLimiterService,
    private readonly ipHasher: IpHasher,
  ) {}

  // ---------- register / verify ----------

  async register(dto: RegisterDto, ip: string): Promise<UserView> {
    await this.requireCaptcha(dto.captchaToken, ip);
    // Hash first on both paths so a duplicate email takes the same time (§9.1, no enumeration).
    const passwordHash = await argon2.hash(dto.password, ARGON2_OPTIONS);
    try {
      const created = await this.users.create({ email: dto.email, passwordHash, name: dto.name });
      await this.sendVerification(created._id, created.email);
      return toUserView(created.toObject());
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
      await this.sendMail(duplicateSignupMail(this.config.appUrl, dto.email));
      // Same 201 body shape as a new account; the id is random and belongs to nobody.
      return {
        id: new Types.ObjectId().toHexString(),
        email: dto.email,
        name: dto.name,
        role: 'user',
        emailVerified: false,
        createdAt: new Date().toISOString(),
      };
    }
  }

  async verifyEmail(token: string): Promise<void> {
    const doc = await this.takeToken(this.verifications, token);
    await this.users.updateOne({ _id: doc.userId }, { $set: { emailVerified: true } }).exec();
    await this.verifications.deleteMany({ userId: doc.userId }).exec();
  }

  /** Always resolves the same way; mail goes out only for an existing, unverified account. */
  async resendVerification(dto: EmailCaptchaDto, ip: string): Promise<void> {
    await this.requireCaptcha(dto.captchaToken, ip);
    const user = await this.users.findOne({ email: dto.email }).lean<UserLean>().exec();
    if (user && !user.emailVerified) await this.sendVerification(user._id, user.email);
  }

  private async sendVerification(userId: Types.ObjectId, email: string): Promise<void> {
    const token = randomToken();
    await this.verifications.deleteMany({ userId }).exec(); // older links stop working
    await this.verifications.create({
      userId,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_SECONDS * 1000),
    });
    await this.sendMail(verifyEmailMail(this.config.appUrl, email, token));
  }

  // ---------- login / refresh / logout ----------

  async login(dto: LoginDto, ip: string): Promise<Issued & { user: UserView }> {
    const lockKey = `lock:login:${sha256(dto.email).slice(0, 32)}:${this.ipHasher.hash(ip)}`;
    const lock = await this.limiter.peek(lockKey);
    if (lock.count >= LOGIN_LOCK.maxFailures) {
      throw new ApiError('ACCOUNT_LOCKED', 'Too many failed attempts, try again later', {
        retryAfterSeconds: lock.retryAfter,
      });
    }

    const user = await this.users
      .findOne({ email: dto.email })
      .select('+passwordHash')
      .lean<UserLean & { passwordHash: string }>()
      .exec();
    // Unknown email still runs argon2 so both cases take about the same time.
    const ok = await this.verifyPassword(user?.passwordHash, dto.password);
    if (!user || !ok) {
      try {
        await this.limiter.hit(lockKey, LOGIN_LOCK.maxFailures, LOGIN_LOCK.windowSeconds);
      } catch {
        throw new ApiError('SERVICE_UNAVAILABLE');
      }
      throw new ApiError('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
    }

    await this.limiter.reset(lockKey);
    const issued = await this.issueTokens(user._id, new Types.ObjectId());
    return { ...issued, user: toUserView(user) };
  }

  /**
   * Rotation with reuse detection (ARCHITECTURE §4): each refresh token works once.
   * - A token rotated less than REFRESH_REUSE_GRACE_MS ago (two tabs refreshing together) gets
   *   another token in the same family, at most REFRESH_REUSE_GRACE_MAX times, nothing revoked.
   * - Any other reuse of a rotated or revoked token revokes its whole family.
   * Both the normal claim and the grace claim are single conditional updates, so concurrent
   * requests can never get more than 1 + REFRESH_REUSE_GRACE_MAX tokens from one token.
   */
  async refresh(rawToken: string | undefined): Promise<Issued> {
    if (!rawToken || !OPAQUE_TOKEN_REGEX.test(rawToken)) throw new ApiError('UNAUTHORIZED');
    const tokenHash = hmacSha256(this.config.refreshTokenSecret, rawToken);
    const doc = await this.refreshTokens.findOne({ tokenHash }).lean().exec();
    if (!doc) throw new ApiError('UNAUTHORIZED');

    const now = new Date(Date.now());
    if (doc.expiresAt <= now) throw new ApiError('UNAUTHORIZED');

    if (!doc.revokedAt && !doc.familyRevokedAt) {
      // Normal rotation: of concurrent requests exactly one claims the token here.
      const claimed = await this.refreshTokens
        .findOneAndUpdate(
          { _id: doc._id, revokedAt: null, familyRevokedAt: null },
          { $set: { revokedAt: now, rotatedAt: now } },
        )
        .lean()
        .exec();
      if (claimed) return this.issueForFamily(doc.userId, doc.familyId);
    }

    // Already used. Inside the grace window: a capped, atomic extra token in the same family.
    const graceStart = new Date(now.getTime() - REFRESH_REUSE_GRACE_MS);
    const grace = await this.refreshTokens
      .findOneAndUpdate(
        {
          _id: doc._id,
          familyRevokedAt: null,
          rotatedAt: trusted({ $gte: graceStart }),
          graceIssues: trusted({ $lt: REFRESH_REUSE_GRACE_MAX }),
        },
        { $inc: { graceIssues: 1 } },
      )
      .lean()
      .exec();
    if (grace) return this.issueForFamily(doc.userId, doc.familyId);

    const current = await this.refreshTokens.findById(doc._id).lean().exec();
    const inWindow =
      !!current?.rotatedAt && current.rotatedAt >= graceStart && !current.familyRevokedAt;
    if (inWindow) {
      // Grace budget used up by a burst: refuse this one request, keep the session alive.
      throw new ApiError('UNAUTHORIZED');
    }
    await this.revokeFamily(doc.familyId, now);
    this.logger.warn(`Refresh token reuse detected; family ${doc.familyId.toHexString()} revoked`);
    throw new ApiError('UNAUTHORIZED');
  }

  /** Issues a token in an existing family, unless the user is gone or the family was revoked meanwhile. */
  private async issueForFamily(userId: Types.ObjectId, familyId: Types.ObjectId): Promise<Issued> {
    const userExists = await this.users.exists({ _id: userId }).exec();
    if (!userExists) throw new ApiError('UNAUTHORIZED');
    const issued = await this.issueTokens(userId, familyId);
    // A logout/reuse revocation that ran between our claim and the insert must still win.
    const revoked = await this.refreshTokens
      .exists({ familyId, familyRevokedAt: trusted({ $ne: null }) })
      .exec();
    if (revoked) {
      await this.revokeFamily(familyId, new Date(Date.now()));
      throw new ApiError('UNAUTHORIZED');
    }
    return issued;
  }

  /** Logout ends the session: the whole family, so a grace re-issue cannot bring it back. */
  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken || !OPAQUE_TOKEN_REGEX.test(rawToken)) return;
    const tokenHash = hmacSha256(this.config.refreshTokenSecret, rawToken);
    const doc = await this.refreshTokens.findOne({ tokenHash }).lean().exec();
    if (doc) await this.revokeFamily(doc.familyId, new Date(Date.now()));
  }

  private async issueTokens(userId: Types.ObjectId, familyId: Types.ObjectId): Promise<Issued> {
    const refreshToken = randomToken();
    await this.refreshTokens.create({
      userId,
      familyId,
      tokenHash: hmacSha256(this.config.refreshTokenSecret, refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
    });
    const payload: AccessTokenPayload = { sub: userId.toHexString(), typ: 'access' };
    const accessToken = await this.jwt.signAsync(payload);
    return { accessToken, refreshToken };
  }

  private async revokeFamily(familyId: Types.ObjectId, now: Date): Promise<void> {
    await this.refreshTokens
      .updateMany({ familyId, revokedAt: null }, { $set: { revokedAt: now } })
      .exec();
    await this.refreshTokens
      .updateMany({ familyId, familyRevokedAt: null }, { $set: { familyRevokedAt: now } })
      .exec();
  }

  // ---------- password reset ----------

  async forgotPassword(dto: EmailCaptchaDto, ip: string): Promise<void> {
    await this.requireCaptcha(dto.captchaToken, ip);
    const user = await this.users.findOne({ email: dto.email }).lean<UserLean>().exec();
    if (!user) return;
    const token = randomToken();
    await this.resets.deleteMany({ userId: user._id }).exec(); // only the newest link works
    await this.resets.create({
      userId: user._id,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_SECONDS * 1000),
    });
    await this.sendMail(passwordResetMail(this.config.appUrl, user.email, token));
  }

  /** New password, all sessions revoked. Proves the mailbox, so the email counts as verified. */
  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const doc = await this.takeToken(this.resets, dto.token);
    const passwordHash = await argon2.hash(dto.newPassword, ARGON2_OPTIONS);
    await this.users
      .updateOne({ _id: doc.userId }, { $set: { passwordHash, emailVerified: true } })
      .exec();
    await this.resets.deleteMany({ userId: doc.userId }).exec();
    const now = new Date(Date.now());
    await this.refreshTokens
      .updateMany({ userId: doc.userId, revokedAt: null }, { $set: { revokedAt: now } })
      .exec();
    // Also closes the grace window of recently rotated tokens.
    await this.refreshTokens
      .updateMany({ userId: doc.userId, familyRevokedAt: null }, { $set: { familyRevokedAt: now } })
      .exec();
  }

  // ---------- helpers used by MeService ----------

  async getUser(userId: string): Promise<UserView> {
    const user = await this.users.findById(userId).lean<UserLean>().exec();
    if (!user) throw new ApiError('UNAUTHORIZED');
    return toUserView(user);
  }

  async checkPassword(userId: string, password: string): Promise<boolean> {
    const user = await this.users
      .findById(userId)
      .select('+passwordHash')
      .lean<{ passwordHash: string }>()
      .exec();
    return this.verifyPassword(user?.passwordHash, password);
  }

  // ---------- internals ----------

  private async verifyPassword(hash: string | undefined, password: string): Promise<boolean> {
    this.dummyHash ??= argon2.hash(randomToken(), ARGON2_OPTIONS);
    const target = hash ?? (await this.dummyHash);
    try {
      const ok = await argon2.verify(target, password);
      return ok && hash !== undefined;
    } catch {
      return false;
    }
  }

  private async requireCaptcha(token: string, ip: string): Promise<void> {
    if (!(await this.captcha.verify(token, ip))) {
      throw new ApiError('CAPTCHA_FAILED', 'Captcha verification failed');
    }
  }

  /** Single-use token: found and deleted in one step. Unknown → TOKEN_INVALID, old → TOKEN_EXPIRED. */
  private async takeToken(
    model: Model<EmailVerification> | Model<PasswordReset>,
    token: string,
  ): Promise<{ userId: Types.ObjectId }> {
    if (!OPAQUE_TOKEN_REGEX.test(token)) throw new ApiError('TOKEN_INVALID', 'Invalid token');
    const doc = await (model as Model<PasswordReset>)
      .findOneAndDelete({ tokenHash: sha256(token) })
      .lean()
      .exec();
    if (!doc) throw new ApiError('TOKEN_INVALID', 'Invalid token');
    if (doc.expiresAt <= new Date()) throw new ApiError('TOKEN_EXPIRED', 'Token expired');
    return { userId: doc.userId };
  }

  /** Mail failure must not change the response (no enumeration); it is logged instead. */
  private async sendMail(message: Parameters<MailService['send']>[0]): Promise<void> {
    try {
      await this.mail.send(message);
    } catch (err) {
      this.logger.error(`Mail (${message.kind}) failed: ${(err as Error).message}`);
    }
  }
}

function isDuplicateKey(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}
