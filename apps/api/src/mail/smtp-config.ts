import { ConfigError } from '../config/config-error';
import { envInt } from '../config/env-number';

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
}

const NAMES = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'] as const;

/** Any provider with SMTP works; nothing here is tied to one. Error messages never hold the login or password. */
export function loadSmtpConfig(env: NodeJS.ProcessEnv): SmtpConfig {
  const missing = NAMES.filter((name) => !env[name]?.trim());
  if (missing.length) {
    throw new ConfigError(`MAIL_PROVIDER=smtp also needs ${missing.join(', ')}`);
  }
  const value = (name: (typeof NAMES)[number]) => (env[name] as string).trim();

  // Never 0: a blank SMTP_PORT is already refused above.
  const port = envInt('SMTP_PORT', 0, { min: 1, max: 65_535 }, env);
  const host = value('SMTP_HOST');
  if (!/^[a-z0-9.:-]+$/i.test(host)) {
    throw new ConfigError('SMTP_HOST must be a host name only, without smtp:// or a path');
  }
  const from = value('SMTP_FROM');
  if (!/^(?:[^<>\r\n]*<[^\s<>@]+@[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+)$/.test(from)) {
    throw new ConfigError('SMTP_FROM must be an address, e.g. Shortlink <no-reply@example.com>');
  }
  return { host, port, user: value('SMTP_USER'), pass: env.SMTP_PASS as string, from };
}
