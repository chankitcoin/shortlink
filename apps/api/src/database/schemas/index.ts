import { ModelDefinition } from '@nestjs/mongoose';
import { User, UserSchema } from './user.schema';
import { RefreshToken, RefreshTokenSchema } from './refresh-token.schema';
import { PasswordReset, PasswordResetSchema } from './password-reset.schema';
import { EmailVerification, EmailVerificationSchema } from './email-verification.schema';
import { Link, LinkSchema } from './link.schema';
import { Click, ClickSchema } from './click.schema';
import { LinkDailyStat, LinkDailyStatSchema } from './link-daily-stat.schema';
import { BlockedDomain, BlockedDomainSchema } from './blocked-domain.schema';
import { RetiredCode, RetiredCodeSchema } from './retired-code.schema';

export * from './user.schema';
export * from './refresh-token.schema';
export * from './password-reset.schema';
export * from './email-verification.schema';
export * from './link.schema';
export * from './click.schema';
export * from './link-daily-stat.schema';
export * from './blocked-domain.schema';
export * from './retired-code.schema';

export const MODEL_DEFINITIONS: ModelDefinition[] = [
  { name: User.name, schema: UserSchema },
  { name: RefreshToken.name, schema: RefreshTokenSchema },
  { name: PasswordReset.name, schema: PasswordResetSchema },
  { name: EmailVerification.name, schema: EmailVerificationSchema },
  { name: Link.name, schema: LinkSchema },
  { name: Click.name, schema: ClickSchema },
  { name: LinkDailyStat.name, schema: LinkDailyStatSchema },
  { name: BlockedDomain.name, schema: BlockedDomainSchema },
  { name: RetiredCode.name, schema: RetiredCodeSchema },
];
