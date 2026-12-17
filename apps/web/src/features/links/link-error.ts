import type { FieldPath, FieldValues, UseFormSetError } from 'react-hook-form';
import { ApiError } from '@/lib/api/client';

const URL_CODES = new Set([
  'URL_INVALID',
  'URL_UNSAFE',
  'URL_PRIVATE_NETWORK',
  'URL_SELF_REFERENCE',
]);
const ALIAS_CODES = new Set(['ALIAS_TAKEN', 'ALIAS_RESERVED']);

/**
 * Puts URL_* errors on the URL field and ALIAS_* on the alias field (so the message sits next to
 * the input); everything else is returned for the form-level alert.
 */
export function applyLinkError<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: { url: FieldPath<T>; alias?: FieldPath<T> },
): string | null {
  if (!(error instanceof ApiError)) return 'บันทึกไม่สำเร็จ กรุณาลองใหม่';
  if (URL_CODES.has(error.code)) {
    setError(fields.url, { type: 'server', message: error.messageTh }, { shouldFocus: true });
    return null;
  }
  if (fields.alias && ALIAS_CODES.has(error.code)) {
    setError(fields.alias, { type: 'server', message: error.messageTh }, { shouldFocus: true });
    return null;
  }
  return error.messageTh;
}
