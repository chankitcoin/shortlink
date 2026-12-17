import { ERROR_CODES } from '@shortlink/shared';
import { ERROR_MESSAGES_TH, errorMessageTh } from '@/lib/errors';

describe('Thai error messages', () => {
  it.each(ERROR_CODES)('%s has a Thai message', (code) => {
    expect(ERROR_MESSAGES_TH[code]).toMatch(/[\u0E00-\u0E7F]/);
  });

  it('falls back to INTERNAL_ERROR for unknown codes', () => {
    expect(errorMessageTh('NOPE')).toBe(ERROR_MESSAGES_TH.INTERNAL_ERROR);
  });
});
