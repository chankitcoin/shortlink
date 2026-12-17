import { Injectable } from '@nestjs/common';
import { lookup } from 'node:dns/promises';

/** The host has no address record (NXDOMAIN / no data). Anything else is a lookup failure. */
export class DnsNotFoundError extends Error {}

/** Resolves a host name to all its addresses. Swapped for a fake in tests (no real DNS in CI). */
export abstract class DnsResolver {
  abstract resolve(host: string): Promise<string[]>;
}

const NOT_FOUND = new Set(['ENOTFOUND', 'ENODATA', 'EAI_NONAME', 'EAI_NODATA']);
export const DNS_TIMEOUT_MS = 3000;

@Injectable()
export class SystemDnsResolver extends DnsResolver {
  async resolve(host: string): Promise<string[]> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('DNS lookup timed out')), DNS_TIMEOUT_MS);
    });
    try {
      const rows = await Promise.race([lookup(host, { all: true, verbatim: true }), timeout]);
      return rows.map((r) => r.address);
    } catch (err) {
      if (NOT_FOUND.has((err as NodeJS.ErrnoException).code ?? ''))
        throw new DnsNotFoundError(host);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}
