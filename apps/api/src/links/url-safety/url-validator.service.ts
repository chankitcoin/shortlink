import { Inject, Injectable, Logger } from '@nestjs/common';
import { MAX_URL_LENGTH } from '@shortlink/shared';
import { ApiError } from '../../common/api-error';
import { APP_CONFIG, AppConfig } from '../../config/app-config';
import { matchesDomain } from '../../common/domain';
import { BlockedDomainsService } from './blocked-domains.service';
import { DnsNotFoundError, DnsResolver } from './dns-resolver';
import { isIpLiteral, isPublicIp } from './ip';
import { SafeBrowsingClient } from './safe-browsing';

export interface CheckedUrl {
  /** WHATWG-normalised URL to store and redirect to (host lower-case/punycode, no CR/LF). */
  href: string;
  /** 'flagged' when Safe Browsing could not answer; the re-check job settles it later. */
  status: 'ok' | 'flagged';
}

/** Suffixes that only exist on internal networks. */
const INTERNAL_SUFFIXES = [
  'localhost',
  'local',
  'internal',
  'intranet',
  'lan',
  'home.arpa',
  'corp',
];

/** Control characters (C0, DEL, C1), space and backslash. */
function hasUnsafeChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    if (c <= 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x5c) return true;
  }
  return false;
}

/**
 * URL rules for new and edited links (ARCHITECTURE §6, test plan API-LNK-03/04/10/11/12/16, SEC-SSRF).
 * The destination is never fetched: only DNS and Safe Browsing are contacted.
 */
@Injectable()
export class UrlValidatorService {
  private readonly logger = new Logger(UrlValidatorService.name);
  private readonly selfHosts: string[];

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly dns: DnsResolver,
    private readonly safeBrowsing: SafeBrowsingClient,
    private readonly blocked: BlockedDomainsService,
  ) {
    this.selfHosts = [
      ...new Set([config.shortHost, new URL(config.apiUrl).hostname].map((h) => h.toLowerCase())),
    ];
  }

  async check(input: string): Promise<CheckedUrl> {
    const url = this.parse(input);
    const host = url.hostname.replace(/\.+$/, '');

    if (this.selfHosts.some((self) => matchesDomain(host, self))) {
      throw new ApiError('URL_SELF_REFERENCE', 'A short link cannot point to this service');
    }
    if (await this.blocked.isBlocked(host)) {
      throw new ApiError('URL_UNSAFE', 'This domain is blocked');
    }
    await this.checkNetwork(host);

    const verdict = await this.safeBrowsing.check(url.href);
    if (verdict === 'unsafe') {
      throw new ApiError('URL_UNSAFE', 'This URL is reported as unsafe by Google Safe Browsing');
    }
    return { href: url.href, status: verdict === 'safe' ? 'ok' : 'flagged' };
  }

  private parse(input: string): URL {
    const raw = input.trim();
    // Control characters, spaces and backslashes are refused before parsing: no CR/LF can reach
    // the Location header and no "evil.test\@good.test" look-alikes (SEC-SSRF-06, SEC-SSRF-10).
    if (!/^https?:\/\//i.test(raw) || hasUnsafeChar(raw)) {
      throw new ApiError('URL_INVALID', 'Only http:// and https:// URLs are allowed');
    }
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new ApiError('URL_INVALID', 'This is not a valid URL');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new ApiError('URL_INVALID', 'Only http:// and https:// URLs are allowed');
    }
    if (url.username || url.password) {
      throw new ApiError('URL_INVALID', 'URLs with a user name or password are not allowed');
    }
    if (!url.hostname.replace(/\.+$/, '')) {
      throw new ApiError('URL_INVALID', 'This is not a valid URL');
    }
    if (url.href.length > MAX_URL_LENGTH) {
      throw new ApiError('URL_INVALID', `URL is longer than ${MAX_URL_LENGTH} characters`);
    }
    return url;
  }

  private async checkNetwork(host: string): Promise<void> {
    const privateNetwork = () =>
      new ApiError('URL_PRIVATE_NETWORK', 'URLs to private or local networks are not allowed');

    if (isIpLiteral(host)) {
      if (!isPublicIp(host)) throw privateNetwork();
      return;
    }
    if (!host.includes('.') || INTERNAL_SUFFIXES.some((s) => matchesDomain(host, s))) {
      throw privateNetwork();
    }

    let addresses: string[];
    try {
      addresses = await this.dns.resolve(host);
    } catch (err) {
      if (err instanceof DnsNotFoundError) {
        throw new ApiError('URL_INVALID', 'This domain does not exist');
      }
      this.logger.warn(`DNS lookup failed: ${(err as Error).message}`);
      throw new ApiError('SERVICE_UNAVAILABLE', 'Could not check the URL, try again');
    }
    if (addresses.length === 0) throw new ApiError('URL_INVALID', 'This domain does not exist');
    if (!addresses.every(isPublicIp)) throw privateNetwork();
  }
}
