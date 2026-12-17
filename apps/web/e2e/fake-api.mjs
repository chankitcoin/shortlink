// Tiny stand-in for the API's redirect endpoint, so E2E can check the /:code rewrite
// end to end through `next start` (status, Location, query and body pass-through).
// Everything else answers 404 JSON; the browser API calls stay on MSW.
import { createServer } from 'node:http';

const port = Number(process.env.FAKE_API_PORT ?? 3199);

/** code (lower-cased, like the API) -> [status, location?] */
const LINKS = {
  abc1234: [302, 'https://example.com/landing?utm=e2e'],
  'perm-alias': [301, 'https://example.org/permanent'],
  gone123: [410],
};

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://fake-api');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end('ok');
  }
  const m = /^\/api\/v1\/r\/([^/]+)$/.exec(url.pathname);
  if (!m) {
    res.writeHead(404, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: { code: 'NOT_FOUND' } }));
  }
  const code = decodeURIComponent(m[1]).toLowerCase();
  const go = url.searchParams.get('go');
  const headers = { 'x-fake-api-code': code, 'cache-control': 'no-store' };
  if (go) {
    // Warning-page "continue" link is relative (?go=token): the query must reach the API.
    res.writeHead(302, { ...headers, location: `https://example.net/after-warning?token=${go}` });
    return res.end();
  }
  const [status, location] = LINKS[code] ?? [404];
  if (location) {
    res.writeHead(status, { ...headers, location });
    return res.end();
  }
  res.writeHead(status, { ...headers, 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><title>${status}</title><p data-fake-api>${status}</p>`);
}).listen(port, '127.0.0.1');
