import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ApiErrorBody, ErrorCode } from '@shortlink/shared';
import { reportError } from '../observability/error-reporting';
import { ApiError } from './api-error';

function codeForStatus(status: number): ErrorCode {
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 503) return 'SERVICE_UNAVAILABLE';
  if (status >= 400 && status < 500) return 'VALIDATION_ERROR';
  return 'INTERNAL_ERROR';
}

/** Express body-parser errors (bad JSON, body too large) carry `status`/`type`. */
interface ParserError {
  status?: number;
  statusCode?: number;
  type?: string;
}

/**
 * Every error leaves the API as `{ error: { code, message } }` (ARCHITECTURE §5).
 * Unknown errors become 500 INTERNAL_ERROR without stack traces or internals.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    let status = 500;
    let body: ApiErrorBody;

    if (exception instanceof ApiError) {
      status = exception.getStatus();
      body = exception.getResponse() as ApiErrorBody;
      if (exception.retryAfterSeconds !== undefined) {
        res.setHeader('Retry-After', String(Math.max(1, exception.retryAfterSeconds)));
      }
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const code = codeForStatus(status);
      const message =
        status === 404 ? 'Not found' : status >= 500 ? 'Internal error' : exception.message;
      body = { error: { code, message } };
    } else if (
      typeof exception === 'object' &&
      exception !== null &&
      ((exception as ParserError).type?.startsWith('entity.') ||
        (exception as ParserError).type === 'request.size.invalid')
    ) {
      const e = exception as ParserError;
      status = e.status ?? e.statusCode ?? 400;
      body = {
        error: {
          code: 'VALIDATION_ERROR',
          message: status === 413 ? 'Request body too large' : 'Malformed request body',
        },
      };
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
      body = { error: { code: 'INTERNAL_ERROR', message: 'Internal error' } };
    }

    if (status >= 500 && !(exception instanceof ApiError)) {
      this.logger.error(exception instanceof Error ? exception.message : String(exception));
      // The route pattern (/links/:id), not the URL the client sent.
      const req = host.switchToHttp().getRequest<Request>();
      const path: unknown = req.route?.path;
      reportError(exception, {
        route: typeof path === 'string' ? `${req.method} ${path}` : undefined,
      });
    }
    res.status(status).json(body);
  }
}
