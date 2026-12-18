import { createHmac, timingSafeEqual } from 'node:crypto';

/** How long the "continue anyway" link on the warning page stays valid. */
export const WARNING_TOKEN_TTL_MS = 10 * 60 * 1000;

function sig(code: string, visitor: string, exp: number, secret: string): string {
  // Domain-separated from the IP hash, which uses the same secret.
  return createHmac('sha256', secret)
    .update(`warn-continue:${code}:${visitor}:${exp}`)
    .digest('base64url');
}

/**
 * Token for `?go=` on a flagged link. Bound to the code and to the visitor (hash of their
 * network) and short-lived, so a shared `/{code}?go=...` link never skips the warning for others.
 */
export function signWarningToken(
  code: string,
  visitor: string,
  secret: string,
  now = Date.now(),
): string {
  const exp = now + WARNING_TOKEN_TTL_MS;
  return `${exp}.${sig(code, visitor, exp, secret)}`;
}

export function verifyWarningToken(
  token: string,
  code: string,
  visitor: string,
  secret: string,
  now = Date.now(),
): boolean {
  const m = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return false;
  const exp = Number(m[1]);
  if (exp <= now || exp > now + WARNING_TOKEN_TTL_MS) return false;
  const a = Buffer.from(m[2] as string);
  const b = Buffer.from(sig(code, visitor, exp, secret));
  return a.length === b.length && timingSafeEqual(a, b);
}
