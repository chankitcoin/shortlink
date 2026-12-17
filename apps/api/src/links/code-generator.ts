import { randomInt } from 'node:crypto';
import { CODE_ALPHABET, CODE_LENGTH } from '@shortlink/shared';

/** Random short code: base36, 7 chars, from the CSPRNG (ARCHITECTURE §9.3). */
export function randomCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}
