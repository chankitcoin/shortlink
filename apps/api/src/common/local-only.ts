import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorBody } from '@shortlink/shared';
import { isLoopbackHost } from '../config/app-config';

/** Headers Cloudflare puts on every request it forwards. */
const CLOUDFLARE_HEADERS = ['cf-ray', 'cf-connecting-ip', 'cf-visitor'];

function isLocalAuthority(authority: string): boolean {
  try {
    return isLoopbackHost(new URL(`http://${authority}`).hostname);
  } catch {
    return false;
  }
}

/**
 * True when the request was made to this machine's own address. A tunnel or reverse proxy shows
 * itself by Cloudflare's headers or by the public name the visitor asked for (Next passes it on in
 * X-Forwarded-Host).
 */
export function isLocalRequest(headers: Request['headers']): boolean {
  if (CLOUDFLARE_HEADERS.some((name) => headers[name] !== undefined)) return false;
  const forwarded = headers['x-forwarded-host'];
  const asked = [headers.host ?? '', ...[forwarded ?? []].flat().flatMap((v) => v.split(','))];
  return asked.every((authority) => isLocalAuthority(authority.trim()));
}

/**
 * Local-only mode has no CAPTCHA and no Safe Browsing. If somebody puts the site online anyway,
 * every API call and short link answers 403 instead of running unprotected.
 */
export function refusePublicRequests(req: Request, res: Response, next: NextFunction): void {
  if (isLocalRequest(req.headers)) return next();
  const body: ApiErrorBody = {
    error: {
      code: 'FORBIDDEN',
      message: 'LOCAL_ONLY_MODE is on: this site is not open to the public',
    },
  };
  res.status(403).json(body);
}
