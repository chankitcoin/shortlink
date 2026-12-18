import ipaddr from 'ipaddr.js';

/**
 * True only for public unicast addresses. Loopback, private, CGNAT, link-local (cloud metadata),
 * unique-local, multicast, documentation, NAT64/6to4/Teredo and IPv4-mapped private all answer false
 * (test plan SEC-SSRF-01..04).
 */
export function isPublicIp(address: string): boolean {
  let ip: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    ip = ipaddr.parse(address.replace(/^\[|\]$/g, ''));
  } catch {
    return false;
  }
  if (ip.kind() === 'ipv6' && (ip as ipaddr.IPv6).isIPv4MappedAddress()) {
    ip = (ip as ipaddr.IPv6).toIPv4Address();
  }
  if (ip.range() !== 'unicast') return false;
  // Global unicast IPv6 is 2000::/3 only. Outside it ipaddr.js still says "unicast", e.g. for the
  // old IPv4-compatible form ::7f00:1 (= 127.0.0.1).
  return ip.kind() === 'ipv4' || ((ip as ipaddr.IPv6).parts[0] ?? 0) >> 13 === 1;
}

export function isIpLiteral(host: string): boolean {
  return ipaddr.isValid(host.replace(/^\[|\]$/g, ''));
}
