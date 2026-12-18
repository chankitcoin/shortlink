import { Injectable } from '@nestjs/common';
import { Resolver } from 'node:dns/promises';

/** The host has no address record (NXDOMAIN / no data). Anything else is a lookup failure. */
export class DnsNotFoundError extends Error {}

/** Resolves a host name to all its addresses. Swapped for a fake in tests (no real DNS in CI). */
export abstract class DnsResolver {
  abstract resolve(host: string): Promise<string[]>;
}

const NOT_FOUND = new Set(['ENOTFOUND', 'ENODATA']);
export const DNS_TIMEOUT_MS = 3000;

/**
 * Asks the name servers directly (c-ares) instead of `dns.lookup`. `lookup` blocks a libuv
 * thread until the OS gives up, and argon2 shares those 4 threads: a few links to a domain whose
 * name server never answers would stall every login. These queries use no thread and are
 * cancelled at the timeout. /etc/hosts is not consulted, which is right for public URLs.
 */
@Injectable()
export class SystemDnsResolver extends DnsResolver {
  async resolve(host: string): Promise<string[]> {
    const resolver = new Resolver({ timeout: 1000, tries: 2 });
    const servers = this.servers();
    if (servers.length) resolver.setServers(servers);
    const timer = setTimeout(() => resolver.cancel(), DNS_TIMEOUT_MS);
    try {
      const results = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
      const addresses: string[] = [];
      for (const r of results) {
        if (r.status === 'fulfilled') addresses.push(...r.value);
        // One family failing must not hide a private address in it: refuse instead of guessing.
        else if (!NOT_FOUND.has((r.reason as NodeJS.ErrnoException).code ?? '')) throw r.reason;
      }
      if (addresses.length === 0) throw new DnsNotFoundError(host);
      return addresses;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Empty = the servers of the operating system. Overridden in tests. */
  protected servers(): string[] {
    return [];
  }
}
