import ipaddr from 'ipaddr.js';

/**
 * The part of an IP that one client controls, for per-client limits. IPv4 → the address itself
 * (also when written as ::ffff:1.2.3.4). IPv6 → its /64: a home line or VPS gets a whole /64, so
 * counting single addresses would hand out 2^64 fresh rate limits.
 */
export function clientNetwork(ip: string): string {
  if (!ipaddr.isValid(ip)) return ip;
  const addr = ipaddr.process(ip);
  if (addr.kind() === 'ipv4') return addr.toString();
  return `${(addr as ipaddr.IPv6).parts
    .slice(0, 4)
    .map((p) => p.toString(16))
    .join(':')}::/64`;
}
