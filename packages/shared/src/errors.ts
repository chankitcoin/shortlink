/** API error codes (ARCHITECTURE §5, §9.5). Error body: `{ error: { code, message } }`. Add new codes via PR. */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'EMAIL_NOT_VERIFIED',
  'INVALID_CREDENTIALS',
  'ACCOUNT_LOCKED',
  'CAPTCHA_FAILED',
  'CAPTCHA_REQUIRED',
  'TOKEN_INVALID',
  'TOKEN_EXPIRED',
  'NOT_FOUND',
  'LINK_DISABLED',
  'LINK_BLOCKED',
  'ALIAS_TAKEN',
  'ALIAS_RESERVED',
  'URL_INVALID',
  'URL_UNSAFE',
  'URL_PRIVATE_NETWORK',
  'URL_SELF_REFERENCE',
  'RATE_LIMITED',
  'SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: { code: ErrorCode; message: string };
}
