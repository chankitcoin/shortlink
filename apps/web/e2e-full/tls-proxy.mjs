/**
 * HTTPS in front of `next start` for E2E (E2E_HTTPS=1), like the real site behind Cloudflare.
 * WebKit needs it: it does not keep the Secure refresh cookie, or our upgrade-insecure-requests
 * CSP, working over plain http://127.0.0.1. The key is made at start, in a temp folder, for this
 * run only, and only 127.0.0.1 is served.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

const port = Number(process.env.TLS_PORT);
const target = Number(process.env.TARGET_PORT);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-tls-'));
const keyFile = path.join(dir, 'key.pem');
const certFile = path.join(dir, 'cert.pem');
execFileSync(
  'openssl',
  // prettier-ignore
  ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', keyFile, '-out', certFile],
  { stdio: 'ignore' },
);
const tls = { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) };
fs.rmSync(dir, { recursive: true });

https
  .createServer(tls, (req, res) => {
    const upstream = http.request(
      {
        host: '127.0.0.1',
        port: target,
        method: req.method,
        path: req.url,
        headers: { ...req.headers, 'x-forwarded-proto': 'https' },
      },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  })
  .listen(port, '127.0.0.1', () => console.log(`E2E https on ${port} -> ${target}`));
