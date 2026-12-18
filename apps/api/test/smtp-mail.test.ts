import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { SMTPServer, SMTPServerOptions } from 'smtp-server';
import { ConfigError, loadConfig } from '../src/config/app-config';
import { MailModule } from '../src/mail/mail.module';
import { MailService } from '../src/mail/mail.service';
import { SmtpMailService, SmtpOptions } from '../src/mail/smtp-mail.service';
import { passwordResetMail } from '../src/mail/templates';

/** Everything here talks to a fake SMTP server on 127.0.0.1; no mail leaves the machine. */

const USER = 'mailer';
const PASS = 'local-test-password';
const TOKEN = 'tokenThatMustNotBeLogged';
const TO = 'alice@mail.test';

let key: string;
let cert: string;
let logs: string[];
const cleanups: (() => Promise<unknown>)[] = [];

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), 'smtp-test-'));
  try {
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1'],
        ...['-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')],
        ...['-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'],
      ],
      { stdio: 'ignore' },
    );
    key = readFileSync(join(dir, 'key.pem'), 'utf8');
    cert = readFileSync(join(dir, 'cert.pem'), 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

beforeEach(() => {
  logs = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
      logs.push(`${level}: ${args.map(String).join(' ')}`);
    });
  }
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  jest.restoreAllMocks();
});

async function fakeServer(options: SMTPServerOptions = {}) {
  const received: string[] = [];
  let connections = 0;
  const server = new SMTPServer({
    key,
    cert,
    authOptional: false,
    closeTimeout: 100,
    onAuth: (auth, _s, done) =>
      auth.username === USER && auth.password === PASS
        ? done(null, { user: USER })
        : done(new Error(`bad login ${auth.password}`)),
    onData: (stream, session, done) => {
      let raw = '';
      stream.on('data', (c: Buffer) => (raw += c.toString('utf8')));
      stream.on('end', () => {
        received.push(
          [`tls=${session.secure}`, ...session.envelope.rcptTo.map((r) => r.address), raw].join(
            '\n',
          ),
        );
        done();
      });
    },
    ...options,
    onConnect: (session, done) => {
      connections++;
      if (options.onConnect) options.onConnect(session, done);
      else done();
    },
  });
  server.on('error', () => undefined); // refused TLS handshakes
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return {
    port: (server.server.address() as AddressInfo).port,
    received,
    connections: () => connections,
  };
}

function client(port: number, options: SmtpOptions = {}, pass = PASS): SmtpMailService {
  const mail = new SmtpMailService(
    { host: 'localhost', port, user: USER, pass, from: 'Shortlink <no-reply@mail.test>' },
    { ca: cert, retryDelaysMs: [20, 20], timeoutMs: 2_000, ...options },
  );
  cleanups.push(() => mail.onApplicationShutdown());
  return mail;
}

const reset = () => passwordResetMail('https://short.test', TO, TOKEN);

async function until(check: () => boolean): Promise<void> {
  const end = Date.now() + 8_000;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out; logs:\n${logs.join('\n')}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

const temporary = (message: string) => Object.assign(new Error(message), { responseCode: 451 });
const permanent = (message: string) => Object.assign(new Error(message), { responseCode: 550 });

describe('SmtpMailService', () => {
  it('sends over STARTTLS with login, and logs neither token nor address', async () => {
    const server = await fakeServer();
    await client(server.port).send(reset());
    await until(() => server.received.length === 1);
    const [mail = ''] = server.received;
    expect(mail).toContain('tls=true');
    expect(mail).toContain(TO);
    expect(mail).toContain('From: Shortlink <no-reply@mail.test>');
    const body = mail.slice(mail.indexOf('\r\n\r\n'));
    const text = /Content-Transfer-Encoding: base64/i.test(mail)
      ? Buffer.from(body, 'base64').toString('utf8')
      : body.replace(/=\r\n/g, '').replace(/=3D/g, '=');
    expect(text).toContain(`https://short.test/auth/reset-password?token=${TOKEN}`);
    await until(() => logs.length > 0);
    expect(logs).toEqual(['log: [password-reset] sent']);
  });

  it('refuses a server without STARTTLS: no login, no mail in clear text', async () => {
    let logins = 0;
    const server = await fakeServer({
      hideSTARTTLS: true,
      disabledCommands: ['STARTTLS'],
      allowInsecureAuth: true,
      onAuth: (_a, _s, done) => {
        logins++;
        done(null, { user: USER });
      },
    });
    await client(server.port).send(reset());
    await until(() => logs.some((l) => l.includes('giving up')));
    expect(logins).toBe(0);
    expect(server.received).toEqual([]);
  });

  it('refuses a certificate that is not trusted', async () => {
    const server = await fakeServer();
    await client(server.port, { ca: undefined }).send(reset());
    await until(() => logs.some((l) => l.includes('giving up')));
    expect(server.received).toEqual([]);
  });

  it('tries again after a temporary error', async () => {
    let calls = 0;
    const server = await fakeServer({
      onRcptTo: (_a, _s, done) => done(++calls < 3 ? temporary(`busy ${TO}`) : null),
    });
    await client(server.port).send(reset());
    await until(() => server.received.length === 1);
    expect(calls).toBe(3);
  });

  it('gives up after the last try, at once on a permanent error, and never logs the reply', async () => {
    const busy = await fakeServer({ onRcptTo: (_a, _s, done) => done(temporary(`busy ${TO}`)) });
    const refused = await fakeServer({ onRcptTo: (_a, _s, done) => done(permanent(`no ${TO}`)) });
    const badLogin = await fakeServer();
    await client(busy.port).send(reset());
    await client(refused.port).send(reset());
    await client(badLogin.port, {}, 'wrong-password-value').send(reset());
    await until(() => logs.filter((l) => l.includes('giving up')).length === 3);
    expect([busy.connections(), refused.connections(), badLogin.connections()]).toEqual([3, 1, 1]);
    for (const secret of [TOKEN, TO, PASS, 'wrong-password-value']) {
      expect(logs.join('\n')).not.toContain(secret);
    }
  });

  it('a silent server ends in a timeout, and send() does not wait for it', async () => {
    const server = await fakeServer({ onConnect: () => undefined });
    const started = Date.now();
    await client(server.port, { timeoutMs: 200, retryDelaysMs: [] }).send(reset());
    expect(Date.now() - started).toBeLessThan(150);
    await until(() => logs.some((l) => l.includes('giving up')));
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('shutdown sends what is queued, cuts retry waits short and is limited in time', async () => {
    const server = await fakeServer();
    const mail = client(server.port);
    for (let i = 0; i < 5; i++) await mail.send(reset());
    await mail.onApplicationShutdown();
    expect(server.received).toHaveLength(5);
    await expect(mail.send(reset())).rejects.toThrow(/stopping/);

    const busy = await fakeServer({ onRcptTo: (_a, _s, done) => done(temporary('busy')) });
    const waiting = client(busy.port, { retryDelaysMs: [60_000] });
    await waiting.send(reset());
    await until(() => logs.some((l) => l.startsWith('warn')));
    const started = Date.now();
    await waiting.onApplicationShutdown();
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(busy.connections()).toBe(2);

    const silent = await fakeServer({ onConnect: () => undefined });
    const stuck = client(silent.port, { timeoutMs: 3_000, shutdownWaitMs: 100 });
    await stuck.send(reset());
    await stuck.onApplicationShutdown();
    expect(logs.some((l) => l.includes('1 mails not sent'))).toBe(true);
  });

  it('refuses more mail than the queue holds', async () => {
    const server = await fakeServer();
    const mail = client(server.port, { maxPending: 1 });
    await mail.send(reset());
    await expect(mail.send(reset())).rejects.toThrow(/too many/);
  });
});

describe('MAIL_PROVIDER=smtp config', () => {
  const env = {
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    REFRESH_TOKEN_SECRET: 'b'.repeat(32),
    IP_HASH_SECRET: 'c'.repeat(32),
    MAIL_PROVIDER: 'smtp',
    SMTP_HOST: 'smtp.mail.test',
    SMTP_PORT: '587',
    SMTP_USER: USER,
    SMTP_PASS: PASS,
    SMTP_FROM: 'Shortlink <no-reply@mail.test>',
  };

  it('reads all five values, in production too', () => {
    const smtp = {
      host: 'smtp.mail.test',
      port: 587,
      user: USER,
      pass: PASS,
      from: 'Shortlink <no-reply@mail.test>',
    };
    expect(loadConfig(env).smtp).toEqual(smtp);
    const prod = {
      ...env,
      NODE_ENV: 'production',
      APP_URL: 'https://short.example',
      API_URL: 'https://short.example',
      TURNSTILE_SECRET: 'not-a-real-secret',
      SAFE_BROWSING_API_KEY: 'test-key-not-real',
    };
    expect(loadConfig(prod).smtp).toEqual(smtp);
    expect(() => loadConfig({ ...prod, SMTP_PASS: '' })).toThrow(/SMTP_PASS/);
  });

  it('names every missing value at once', () => {
    const load = () => loadConfig({ ...env, SMTP_HOST: '', SMTP_PASS: ' ', SMTP_FROM: undefined });
    expect(load).toThrow(ConfigError);
    expect(load).toThrow(/SMTP_HOST, SMTP_PASS, SMTP_FROM$/);
  });

  it.each([
    ['SMTP_PORT', '0'],
    ['SMTP_PORT', '70000'],
    ['SMTP_PORT', '587x'],
    ['SMTP_HOST', 'smtp://mail.test'],
    ['SMTP_FROM', 'Shortlink'],
    ['SMTP_FROM', 'a@mail.test\r\nBcc: b@mail.test'],
  ])('refuses %s=%j without repeating other values', (name, value) => {
    const load = () => loadConfig({ ...env, [name]: value });
    expect(load).toThrow(ConfigError);
    expect(load).toThrow(new RegExp(name));
    expect(load).not.toThrow(new RegExp(PASS));
  });

  it('the app uses it (MailModule)', () => {
    const providers = Reflect.getMetadata('providers', MailModule) as {
      provide?: unknown;
      useFactory?: (...args: unknown[]) => MailService;
    }[];
    const factory = providers.find((p) => p.provide === MailService)?.useFactory;
    expect(factory?.(loadConfig(env))).toBeInstanceOf(SmtpMailService);
  });
});
