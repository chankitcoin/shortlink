import { ValidationError, ValidationPipe } from '@nestjs/common';
import { ApiError } from './api-error';

function firstMessage(errors: ValidationError[], parent = ''): string {
  for (const e of errors) {
    const path = parent ? `${parent}.${e.property}` : e.property;
    if (e.constraints) {
      const msg = Object.values(e.constraints)[0];
      if (msg) return msg.startsWith(e.property) ? `${path}${msg.slice(e.property.length)}` : msg;
    }
    if (e.children?.length) return firstMessage(e.children, path);
  }
  return 'Invalid request';
}

/** ARCHITECTURE §6: whitelist + forbidNonWhitelisted + transform; errors use VALIDATION_ERROR. */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    forbidUnknownValues: true,
    stopAtFirstError: true,
    validationError: { target: false, value: false },
    exceptionFactory: (errors) => new ApiError('VALIDATION_ERROR', firstMessage(errors)),
  });
}
