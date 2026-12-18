import { Controller, Get, Inject, Logger, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ALIAS_REGEX, ErrorCode, normalizeCode } from '@shortlink/shared';
import { ClicksQueue } from '../clicks/clicks.queue';
import { countryFrom, parseUserAgent, referrerHost } from '../clicks/click-enrich';
import { clientIp } from '../common/request-context';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { IpHasher } from '../rate-limit/ip-hasher.service';
import { LinkResolver, ResolvedLink } from './link-resolver.service';
import { RedirectRateLimiter } from './redirect-rate-limit';
import { signWarningToken, verifyWarningToken } from './warning-token';
import {
  PAGE_CSP,
  blockedPage,
  inactivePage,
  notFoundPage,
  rateLimitedPage,
  unavailablePage,
  warningPage,
} from './pages';

/** Policy sent with the 302: the destination sees only our origin, never the full short URL path. */
export const REDIRECT_REFERRER_POLICY = 'strict-origin-when-cross-origin';

/**
 * GET /r/:code (outside the /api/v1 prefix). Status rules: ARCHITECTURE §9.4.
 * Order: format check → rate limit → lookup → status → 302 + fire-and-forget click.
 */
@Controller('r')
export class RedirectController {
  private readonly log = new Logger(RedirectController.name);

  constructor(
    private readonly resolver: LinkResolver,
    private readonly limiter: RedirectRateLimiter,
    private readonly clicks: ClicksQueue,
    private readonly ipHasher: IpHasher,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get(':code')
  async redirect(@Param('code') rawCode: string, @Req() req: Request, @Res() res: Response) {
    res.setHeader('Cache-Control', 'private, max-age=0');
    res.setHeader('X-Robots-Tag', 'noindex');

    const code = normalizeCode(String(rawCode));
    if (!ALIAS_REGEX.test(code)) return this.page(req, res, 404, 'NOT_FOUND', notFoundPage());

    const ip = clientIp(req);
    const visitor = this.ipHasher.hashNetwork(ip);
    const rl = await this.limiter.hit(visitor);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfter));
      return this.page(req, res, 429, 'RATE_LIMITED', rateLimitedPage());
    }

    let link: ResolvedLink | null;
    try {
      ({ link } = await this.resolver.resolve(code));
    } catch (err) {
      this.log.error(`lookup failed for a code: ${(err as Error).message}`);
      res.setHeader('Retry-After', '5');
      return this.page(req, res, 503, 'SERVICE_UNAVAILABLE', unavailablePage());
    }

    if (!link) return this.page(req, res, 404, 'NOT_FOUND', notFoundPage());
    if (link.status === 'blocked') return this.page(req, res, 410, 'LINK_BLOCKED', blockedPage());
    if (!link.active || (link.exp !== null && link.exp <= Date.now())) {
      return this.page(req, res, 410, 'LINK_DISABLED', inactivePage());
    }
    if (link.status === 'flagged') {
      const go = typeof req.query.go === 'string' ? req.query.go : '';
      if (!verifyWarningToken(go, code, visitor, this.config.ipHashSecret)) {
        const token = signWarningToken(code, visitor, this.config.ipHashSecret);
        return this.html(res, 200, warningPage(hostOf(link.url), `?go=${token}`));
      }
    }

    if (req.method === 'GET') this.recordClick(link, this.ipHasher.hash(ip), req);
    res.setHeader('Referrer-Policy', REDIRECT_REFERRER_POLICY);
    return res.redirect(302, link.url);
  }

  private recordClick(link: ResolvedLink, ipHash: string, req: Request) {
    const ua = parseUserAgent(req.headers['user-agent']);
    if (ua.isBot) return;
    this.clicks.enqueue({
      linkId: link.id,
      userId: link.userId,
      ts: Date.now(),
      ipHash,
      country: countryFrom(req.headers['cf-ipcountry']),
      device: ua.device,
      browser: ua.browser,
      referrer: referrerHost(req.headers.referer),
    });
  }

  private page(req: Request, res: Response, status: number, code: ErrorCode, html: string) {
    if (wantsJson(req)) {
      res.setHeader('Referrer-Policy', 'no-referrer');
      return res.status(status).json({ error: { code, message: MESSAGES[code] ?? code } });
    }
    return this.html(res, status, html);
  }

  private html(res: Response, status: number, html: string) {
    res.setHeader('Content-Security-Policy', PAGE_CSP);
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(status).type('html').send(html);
  }
}

function wantsJson(req: Request): boolean {
  const accept = req.headers.accept ?? '';
  return accept.includes('application/json') && !accept.includes('text/html');
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  NOT_FOUND: 'Link not found',
  LINK_DISABLED: 'Link is disabled or expired',
  LINK_BLOCKED: 'Link was blocked as unsafe',
  RATE_LIMITED: 'Too many requests',
  SERVICE_UNAVAILABLE: 'Service temporarily unavailable',
};

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.slice(0, 100);
  }
}
