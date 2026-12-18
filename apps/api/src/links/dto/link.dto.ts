import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidateIf,
} from 'class-validator';
import { MAX_URL_LENGTH } from '@shortlink/shared';
import { LINK_SORTS, LinkSort } from '../../database/repositories/links.repository';
import { SEARCH_MAX_LENGTH, SEARCH_MAX_WORDS, searchWords } from '../../database/search';
import type { LinkStatus } from '../../database/schemas/link.schema';

/**
 * IsString/IsBoolean come before anything else, so `{"$ne": null}` or `q[$ne]=` is a 400
 * VALIDATION_ERROR (SEC-NOSQL-03). Unknown fields (userId, code, status, clickCount) are 400 too.
 */
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Only plain digits become numbers; "abc", "1.5", "-1" or arrays stay invalid and fail IsInt. */
const digits = ({ value }: { value: unknown }) =>
  typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : value;

/** Query flags: exactly "true" or "false"; anything else (1, yes, arrays) stays as is and fails @IsBoolean. */
const boolFlag = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

/**
 * The field may be left out, but `null` is validated (and refused). `@IsOptional()` would skip
 * every check for null and let it reach the service and the database.
 */
const IsDefinedOrMissing = () => ValidateIf((_, value) => value !== undefined);

export const LIST_LIMIT_MAX = 100;
export const TITLE_MAX = 200;
export const LINK_STATUSES: LinkStatus[] = ['ok', 'flagged', 'blocked'];

export class CreateLinkDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_URL_LENGTH)
  originalUrl!: string;

  /** Format and reserved words are checked in LinksService (ALIAS_RESERVED needs its own code). */
  @IsDefinedOrMissing()
  @IsString()
  @MaxLength(64)
  alias?: string;

  @IsDefinedOrMissing()
  @Transform(trim)
  @IsString()
  @MaxLength(TITLE_MAX)
  title?: string;
}

export class UpdateLinkDto {
  @IsDefinedOrMissing()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_URL_LENGTH)
  originalUrl?: string;

  @IsDefinedOrMissing()
  @Transform(trim)
  @IsString()
  @MaxLength(TITLE_MAX)
  title?: string;

  @IsDefinedOrMissing()
  @IsBoolean()
  isActive?: boolean;
}

@ValidatorConstraint({ name: 'maxSearchWords' })
class MaxSearchWords implements ValidatorConstraintInterface {
  validate(q: unknown): boolean {
    return typeof q === 'string' && searchWords(q).length <= SEARCH_MAX_WORDS;
  }
  defaultMessage(): string {
    return `q must have at most ${SEARCH_MAX_WORDS} words`;
  }
}

export class ListLinksQuery {
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  @Validate(MaxSearchWords)
  q?: string;

  @IsOptional()
  @IsString()
  @IsIn(LINK_STATUSES)
  status?: LinkStatus;

  /** true = active links only, false = disabled ("ปิดใช้งาน") only, omitted = both. */
  @IsOptional()
  @Transform(boolFlag)
  @IsBoolean({ message: 'isActive must be true or false' })
  isActive?: boolean;

  @IsOptional()
  @Transform(digits)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page: number = 1;

  /** More than 100 is a 400, not a silent clamp (ARCHITECTURE §9.6). */
  @IsOptional()
  @Transform(digits)
  @IsInt()
  @Min(1)
  @Max(LIST_LIMIT_MAX)
  limit: number = 20;

  @IsOptional()
  @IsString()
  @IsIn(LINK_SORTS)
  sort: LinkSort = '-createdAt';
}

export class QrQuery {
  @IsOptional()
  @IsString()
  @IsIn(['png', 'svg'])
  format: 'png' | 'svg' = 'png';
}
