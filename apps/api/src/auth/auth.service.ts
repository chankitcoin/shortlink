import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { Model, Types } from 'mongoose';
import * as argon2 from 'argon2';
import type { CaptchaAction } from '@shortlink/shared';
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
import { MailMessage, MailService } from '../mail/mail.service';
import { duplicateSignupMail, passwordResetMail, verifyEmailMail } from '../mail/templates';
import { IpHasher } from '../rate-limit/ip-hasher.service';
import { PublicLimits } from '../rate-limit/public-limits';
import { HitResult, RateLimiterService } from '../rate-limit/rate-limiter.service';
import {
  EmailCaptchaDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth.dto';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
/** ARCHITECTURE §4: 5 wrong passwords per email+IP within 15 minutes → temporary lock. */
export const LOGIN_LOCK = { maxFailures: 5, windowSeconds: 15 * 60 } as const;

/**
 * Failed logins per account from all IPs together: past this, every login for that email needs a
 * captcha. Not a lock, or anybody could keep the owner out by typing wrong passwords.
 */
export const LOGIN_CAPTCHA = { afterFailures: 10, windowSeconds: 60 * 60 } as const;

/**
 * Wrong passwords on POST /me/delete and /auth/verify-email, per account and from any IP: the
 * caller already holds a session or the mailed link.
 */
export const PASSWORD_CHECK_LOCK = { maxFailures: 5, windowSeconds: 15 * 60 } as const;
/** Mails one address can be sent per hour and kind, whoever asks (no mail bombing). */
export const MAIL_LIMIT = { limit: 5, windowSeconds: 60 * 60 } as const;

/** Too many refreshes of one token at once: this request is refused, the session lives on. */
export class RefreshBusyError extends ApiError {
  constructor() {
    super('UNAUTHORIZED');
  }
}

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
  /** Seconds since the epoch, added by the JWT library. */
  iat?: number;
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
export class AuthService implements OnModuleDestroy {
  private readonly logger = new Logger(AuthService.name);
  private dummyHash?: Promise<string>;
  private readonly outbox = new Set<Promise<void>>();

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
    private readonly publicLimits: PublicLimits,
  ) {}

  /** Let mails that are still being handed over finish before the process stops. */
  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.outbox);
  }

  // ---------- register / verify ----------

  async register(dto: RegisterDto, ip: string): Promise<UserView> {
    await this.publicLimits.consume('register', ip);
    await this.requireCaptcha(dto.captchaToken, ip, 'register');
    // Hash first on both paths so a duplicate email takes the same time (§9.1, no enumeration).
    const passwordHash = await argon2.hash(dto.password, ARGON2_OPTIONS);
    const mayNotify = await this.mayMail('duplicate-signup', dto.email);
    try {
      const created = await this.users.create({ email: dto.email, passwordHash, name: dto.name });
      await this.sendVerification(created._id, created.email);
      return toUserView(created.toObject());
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
      if (this.mailOn) await this.sameWorkForUnknown(this.verifications);
      if (mayNotify && this.mailOn)
        this.sendMail(duplicateSignupMail(this.config.appUrl, dto.email));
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

  /**
   * Needs the mailed token and the password chosen at sign-up. With the token alone, a stranger
   * could sign up with someone's address, wait for the owner to click the link, and then use a
   * verified account with a password the owner never set. An owner who did not sign up uses
   * "forgot password" instead: that sets a new password and ends every session.
   */
  async verifyEmail({ token, password }: VerifyEmailDto): Promise<void> {
    const { userId } = await this.peekToken(this.verifications, token);
    const ok = await this.checkPassword(userId.toHexString(), password, 'verify');
    // 403 like /me/delete. The link stays valid, so a typo costs nothing.
    if (!ok) throw new ApiError('INVALID_CREDENTIALS', 'Wrong password', { status: 403 });
    const doc = await this.takeToken(this.verifications, token);
    await this.users.updateOne({ _id: doc.userId }, { $set: { emailVerified: true } }).exec();
    await this.verifications.deleteMany({ userId: doc.userId }).exec();
  }

  /** Always resolves the same way; mail goes out only for an existing, unverified account. */
  async resendVerification(dto: EmailCaptchaDto, ip: string): Promise<void> {
    this.requireMail();
    await this.requireCaptcha(dto.captchaToken, ip, 'resend-verification');
    if (!(await this.mayMail('verify-email', dto.email))) return;
    const user = await this.users.findOne({ email: dto.email }).lean<UserLean>().exec();
    if (user && !user.emailVerified) await this.sendVerification(user._id, user.email);
    else await this.sameWorkForUnknown(this.verifications);
  }

  private async sendVerification(userId: Types.ObjectId, email: string): Promise<void> {
    if (!this.mailOn) return;
    const token = randomToken();
    await this.verifications.deleteMany({ userId }).exec(); // older links stop working
    await this.verifications.create({
      userId,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_SECONDS * 1000),
    });
    this.sendMail(verifyEmailMail(this.config.appUrl, email, token));
  }

  // ---------- login / refresh / logout ----------

  async login(dto: LoginDto, ip: string): Promise<Issued & { user: UserView }> {
    // Keyed by the typed email, so unknown addresses behave exactly like real accounts.
    const emailKey = sha256(dto.email).slice(0, 32);
    const lockKey = `lock:login:${emailKey}:${this.ipHasher.hashNetwork(ip)}`;
    const failuresKey = `rl:login-failures:${emailKey}`;
    const locked = await this.limiter.peek(lockKey);
    if (locked.count >= LOGIN_LOCK.maxFailures) throw accountLocked('login', locked.retryAfter);
    // Before the email+IP count, so being asked for a captcha does not cost one of the 5 tries.
    await this.requireCaptchaAfterFailures(failuresKey, dto.captchaToken, ip);
    await this.countAttempt(lockKey, LOGIN_LOCK, 'login');

    const user = await this.users
      .findOne({ email: dto.email })
      .select('+passwordHash')
      .lean<UserLean & { passwordHash: string }>()
      .exec();
    // Unknown email still runs argon2 so both cases take about the same time.
    const ok = await this.verifyPassword(user?.passwordHash, dto.password);
    if (!user || !ok) throw new ApiError('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);

    await Promise.all([this.limiter.reset(lockKey), this.limiter.reset(failuresKey)]);
    const familyId = new Types.ObjectId();
    const issued = await this.issueTokens(user._id, familyId);
    // A password reset or account deletion that ran since we read the hash must win.
    const { _id, passwordHash } = user;
    if (!(await this.users.exists({ _id, passwordHash }).exec())) {
      await this.refreshTokens.deleteMany({ familyId }).exec();
      throw new ApiError('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
    }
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
      throw new RefreshBusyError();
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
    this.requireMail();
    await this.requireCaptcha(dto.captchaToken, ip, 'forgot-password');
    // Over the cap nothing changes either, so the last link sent stays valid.
    if (!(await this.mayMail('password-reset', dto.email))) return;
    const user = await this.users.findOne({ email: dto.email }).lean<UserLean>().exec();
    if (!user) return this.sameWorkForUnknown(this.resets);
    const token = randomToken();
    await this.resets.deleteMany({ userId: user._id }).exec(); // only the newest link works
    await this.resets.create({
      userId: user._id,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_SECONDS * 1000),
    });
    this.sendMail(passwordResetMail(this.config.appUrl, user.email, token));
  }

  /** New password, all sessions revoked. Proves the mailbox, so the email counts as verified. */
  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const doc = await this.takeToken(this.resets, dto.token);
    const passwordHash = await argon2.hash(dto.newPassword, ARGON2_OPTIONS);
    const now = new Date(Date.now());
    await this.users
      .updateOne(
        { _id: doc.userId },
        { $set: { passwordHash, emailVerified: true, sessionsValidFrom: now } },
      )
      .exec();
    await this.resets.deleteMany({ userId: doc.userId }).exec();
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

  /** Throws ACCOUNT_LOCKED after 5 wrong passwords in 15 minutes for this account, from any IP. */
  async checkPassword(
    userId: string,
    password: string,
    purpose: 'delete' | 'verify',
  ): Promise<boolean> {
    const lockKey = `lock:password:${purpose}:${userId}`;
    await this.countAttempt(lockKey, PASSWORD_CHECK_LOCK, purpose);
    const user = await this.users
      .findById(userId)
      .select('+passwordHash')
      .lean<{ passwordHash: string }>()
      .exec();
    const ok = await this.verifyPassword(user?.passwordHash, password);
    if (ok) await this.limiter.reset(lockKey);
    return ok;
  }

  // ---------- internals ----------

  private get mailOn(): boolean {
    return this.config.mailProvider !== 'none';
  }

  /** MAIL_PROVIDER=none: say so, instead of "we sent a link" that never comes. */
  private requireMail(): void {
    if (!this.mailOn) throw new ApiError('SERVICE_UNAVAILABLE', 'This site does not send email');
  }

  /**
   * Counts the attempt *before* the password is checked (a success resets the counter), so
   * parallel guesses cannot all pass the check while the counter is still low.
   */
  private async countAttempt(
    key: string,
    lock: { maxFailures: number; windowSeconds: number },
    purpose: LockPurpose,
  ): Promise<void> {
    const hit = await this.hitOr503(key, lock.maxFailures, lock.windowSeconds);
    if (!hit.allowed) throw accountLocked(purpose, hit.retryAfter);
  }

  /** Also counted before the password check, for the same reason as countAttempt. */
  private async requireCaptchaAfterFailures(
    key: string,
    token: string | undefined,
    ip: string,
  ): Promise<void> {
    const { afterFailures, windowSeconds } = LOGIN_CAPTCHA;
    if ((await this.hitOr503(key, afterFailures, windowSeconds)).allowed) return;
    if (!token) {
      throw new ApiError('CAPTCHA_REQUIRED', 'Too many failed logins, solve the captcha to go on');
    }
    await this.requireCaptcha(token, ip, 'login');
  }

  /** Counted for unknown addresses too, so the cap says nothing about who has an account. */
  private async mayMail(kind: MailMessage['kind'], email: string): Promise<boolean> {
    const key = `rl:mail:${kind}:${sha256(email).slice(0, 32)}`;
    return (await this.hitOr503(key, MAIL_LIMIT.limit, MAIL_LIMIT.windowSeconds)).allowed;
  }

  private async hitOr503(key: string, limit: number, windowSeconds: number): Promise<HitResult> {
    try {
      return await this.limiter.hit(key, limit, windowSeconds);
    } catch {
      throw new ApiError('SERVICE_UNAVAILABLE');
    }
  }

  /** The same two round trips as replacing a token, so "no such account" takes as long. */
  private async sameWorkForUnknown(
    model: Model<EmailVerification> | Model<PasswordReset>,
  ): Promise<void> {
    const userId = new Types.ObjectId();
    await (model as Model<PasswordReset>).deleteMany({ userId }).exec();
    await (model as Model<PasswordReset>).updateOne({ userId }, { $set: { userId } }).exec();
  }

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

  private async requireCaptcha(token: string, ip: string, action: CaptchaAction): Promise<void> {
    if (!(await this.captcha.verify(token, ip, action))) {
      throw new ApiError('CAPTCHA_FAILED', 'Captcha verification failed');
    }
  }

  /** Same answers as takeToken, but the token stays usable. */
  private async peekToken(
    model: Model<EmailVerification>,
    token: string,
  ): Promise<{ userId: Types.ObjectId }> {
    if (!OPAQUE_TOKEN_REGEX.test(token)) throw new ApiError('TOKEN_INVALID', 'Invalid token');
    const doc = await model
      .findOne({ tokenHash: sha256(token) })
      .lean()
      .exec();
    return usableToken(doc);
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
    return usableToken(doc);
  }

  /**
   * Not awaited by callers: a mail provider takes hundreds of ms, and only existing accounts get
   * mail, so waiting would tell an attacker who has one. Failures are logged, never returned.
   */
  private sendMail(message: MailMessage): void {
    const job = this.mail
      .send(message)
      .catch((err: Error) => this.logger.error(`Mail (${message.kind}) failed: ${err.message}`))
      .finally(() => this.outbox.delete(job));
    this.outbox.add(job);
  }
}

type LockPurpose = 'login' | 'delete' | 'verify';

const LOCKED_MESSAGE: Record<LockPurpose, string> = {
  login: 'Too many failed attempts, try again later',
  delete: 'Too many wrong passwords, deleting this account is paused, try again later',
  verify: 'Too many wrong passwords, verifying this email is paused, try again later',
};

function accountLocked(purpose: LockPurpose, retryAfterSeconds: number): ApiError {
  return new ApiError('ACCOUNT_LOCKED', LOCKED_MESSAGE[purpose], { retryAfterSeconds });
}

function usableToken(doc: { userId: Types.ObjectId; expiresAt: Date } | null): {
  userId: Types.ObjectId;
} {
  if (!doc) throw new ApiError('TOKEN_INVALID', 'Invalid token');
  if (doc.expiresAt <= new Date()) throw new ApiError('TOKEN_EXPIRED', 'Token expired');
  return { userId: doc.userId };
}

function isDuplicateKey(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}
