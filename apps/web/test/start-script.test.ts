import pkg from '../package.json';

it('`npm start` listens on this machine only unless WEB_HOST says otherwise', () => {
  // The API believes the X-Forwarded-For our web server passes on (TRUST_PROXY=loopback), so a web
  // port that others can reach without Cloudflare would let them choose their own IP.
  expect(pkg.scripts.start).toMatch(/^next start .*-H \$\{WEB_HOST:-127\.0\.0\.1\}$/);
});
