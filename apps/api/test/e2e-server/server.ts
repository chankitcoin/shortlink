/**
 * Real API for full-stack E2E (apps/web/playwright.fullstack.config.ts). Test-only, never deployed.
 *
 * - Same app and fakes as the API contract tests (test/api/harness.ts): private
 *   mongodb-memory-server, redis-memory-server (CI: the workflow's Redis), fake captcha, DNS,
 *   Safe Browsing and an in-memory mailbox. Nothing calls Cloudflare, Google or a real mailbox.
 * - The browser stub of Turnstile sends `${E2E_CAPTCHA_TOKEN}.${action}`; only a token made for the
 *   form's own action passes, like the real verifier.
 * - A second port on 127.0.0.1 is not part of the app. It serves the mailbox to the tests
 *   (GET /mail/last?to=&kind= → { token, link }) and a fake destination page (GET /landing)
 *   that the browser reaches for http://dest.e2e.test via --host-resolver-rules.
 *   POST /safe-browsing?state=up|down|unsafe sets the fake Safe Browsing answer for dest.e2e.test;
 *   POST /safety-recheck runs the real re-check job once (flagged → ok or blocked).
 *   GET /refreshes?token= → { count }: how many POST /auth/refresh calls arrived with that cookie.
 *
 * Run: npx ts-node --transpile-only test/e2e-server/server.ts (from apps/api)
 */
import http from 'node:http';
import { LinkSafetyRecheckService } from '../../src/links/link-safety-recheck.service';
import { startApi } from '../api/harness';

const API_PORT = Number(process.env.E2E_API_PORT ?? 4100);
const MAIL_PORT = Number(process.env.E2E_MAIL_PORT ?? 4101);
const WEB_URL = process.env.E2E_WEB_URL ?? 'http://127.0.0.1:3101';
const DEST_HOST = 'dest.e2e.test';
export const E2E_CAPTCHA_TOKEN = 'e2e-captcha-token';

async function main() {
  const ctx = await startApi({
    dbName: 'shortlink_test_e2e',
    // The browser talks to the API through Next's /api/v1 rewrite, so both are the web origin.
    env: { APP_URL: WEB_URL, API_URL: WEB_URL, CLICK_FLUSH_MS: '50', TRUST_PROXY: 'loopback' },
  });
  ctx.captcha.verify = async (token: string, _ip: string, action: string) => {
    ctx.captcha.calls.push(token);
    return token === `${E2E_CAPTCHA_TOKEN}.${action}`;
  };
  await ctx.app.listen(API_PORT, '127.0.0.1');

  // What really arrived: WebKit does not show the Cookie header of an intercepted request.
  const refreshes = new Map<string, number>();
  (ctx.app.getHttpServer() as http.Server).prependListener('request', (req) => {
    if (req.method !== 'POST' || !req.url?.endsWith('/auth/refresh')) return;
    const token = /refresh_token=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    if (token) refreshes.set(token, (refreshes.get(token) ?? 0) + 1);
  });

  const mailbox = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/landing') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>dest</title><h1>dest-e2e-landing</h1>');
      return;
    }
    if (req.method === 'POST' && url.pathname === '/safe-browsing') {
      const state = url.searchParams.get('state');
      ctx.safeBrowsing.down = state === 'down';
      if (state === 'unsafe') ctx.safeBrowsing.unsafeHosts.add(DEST_HOST);
      else ctx.safeBrowsing.unsafeHosts.delete(DEST_HOST);
      res.writeHead(204).end();
      return;
    }
    if (req.method === 'POST' && url.pathname === '/safety-recheck') {
      ctx.app
        .get(LinkSafetyRecheckService, { strict: false })
        .run()
        .then(
          (r) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(r)),
          (err: Error) => res.writeHead(500).end(err.message),
        );
      return;
    }
    if (req.method === 'GET' && url.pathname === '/refreshes') {
      const count = refreshes.get(url.searchParams.get('token') ?? '') ?? 0;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ count }));
      return;
    }
    if (req.method !== 'GET' || url.pathname !== '/mail/last') {
      res.writeHead(404).end();
      return;
    }
    const to = url.searchParams.get('to') ?? '';
    const kind = url.searchParams.get('kind');
    const mail = ctx.mail
      .to(to)
      .filter((m) => !kind || m.kind === kind)
      .at(-1);
    const link = mail ? /https?:\/\/\S+token=[A-Za-z0-9_-]+/.exec(mail.text)?.[0] : undefined;
    const token = link ? new URL(link).searchParams.get('token') : undefined;
    res.writeHead(link ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(link ? { token, link } : { error: 'no mail' }));
  });
  await new Promise<void>((resolve) => mailbox.listen(MAIL_PORT, '127.0.0.1', resolve));
  console.log(`E2E API ready on http://127.0.0.1:${API_PORT} (mailbox :${MAIL_PORT})`);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    mailbox.close();
    await ctx.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
