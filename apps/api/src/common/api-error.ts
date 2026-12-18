import { HttpException, HttpStatus } from '@nestjs/common';
import type { ApiErrorBody, ErrorCode } from '@shortlink/shared';

/** HTTP status for each error code (ARCHITECTURE §5, §9.5, §10.4). */
const STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: HttpStatus.BAD_REQUEST,
  UNAUTHORIZED: HttpStatus.UNAUTHORIZED,
  FORBIDDEN: HttpStatus.FORBIDDEN,
  EMAIL_NOT_VERIFIED: HttpStatus.FORBIDDEN,
  INVALID_CREDENTIALS: HttpStatus.UNAUTHORIZED,
  ACCOUNT_LOCKED: HttpStatus.LOCKED,
  CAPTCHA_FAILED: HttpStatus.FORBIDDEN,
  CAPTCHA_REQUIRED: HttpStatus.FORBIDDEN,
  TOKEN_INVALID: HttpStatus.BAD_REQUEST,
  TOKEN_EXPIRED: HttpStatus.BAD_REQUEST,
  NOT_FOUND: HttpStatus.NOT_FOUND,
  LINK_DISABLED: HttpStatus.GONE,
  LINK_BLOCKED: HttpStatus.GONE,
  ALIAS_TAKEN: HttpStatus.CONFLICT,
  ALIAS_RESERVED: HttpStatus.BAD_REQUEST,
  URL_INVALID: HttpStatus.BAD_REQUEST,
  URL_UNSAFE: HttpStatus.BAD_REQUEST,
  URL_PRIVATE_NETWORK: HttpStatus.BAD_REQUEST,
  URL_SELF_REFERENCE: HttpStatus.BAD_REQUEST,
  RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  SERVICE_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
  INTERNAL_ERROR: HttpStatus.INTERNAL_SERVER_ERROR,
};

const DEFAULT_MESSAGE: Partial<Record<ErrorCode, string>> = {
  UNAUTHORIZED: 'Authentication required',
  FORBIDDEN: 'Forbidden',
  NOT_FOUND: 'Not found',
  LINK_DISABLED: 'This link is disabled or expired',
  LINK_BLOCKED: 'This link has been blocked',
  RATE_LIMITED: 'Too many requests, try again later',
  SERVICE_UNAVAILABLE: 'Service temporarily unavailable',
  INTERNAL_ERROR: 'Internal error',
};

/** The only error type services throw. Rendered as `{ error: { code, message } }`. */
export class ApiError extends HttpException {
  constructor(
    readonly code: ErrorCode,
    message?: string,
    options: { status?: number; retryAfterSeconds?: number } = {},
  ) {
    const body: ApiErrorBody = {
      error: { code, message: message ?? DEFAULT_MESSAGE[code] ?? code },
    };
    super(body, options.status ?? STATUS[code]);
    this.retryAfterSeconds = options.retryAfterSeconds;
  }

  readonly retryAfterSeconds: number | undefined;
}

export function statusFor(code: ErrorCode): number {
  return STATUS[code];
}
