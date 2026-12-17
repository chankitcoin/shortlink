/**
 * "Bad.Example." / ".bücher.test" → "bad.example" / "xn--bcher-kva.test" (WHATWG host: lower-case,
 * punycode, no leading/trailing dots). Returns null for anything that is not a plain domain
 * (scheme, path, port, user info, single label).
 */
export function normalizeDomain(raw: string): string | null {
  const entry = raw.trim().replace(/^\.+|\.+$/g, '');
  if (!entry || /[/\\:@?#\s]/.test(entry)) return null;
  let host: string;
  try {
    host = new URL(`http://${entry}`).hostname;
  } catch {
    return null;
  }
  return host.includes('.') ? host : null;
}

/** True when `host` is `domain` or one of its subdomains. */
export function matchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}
