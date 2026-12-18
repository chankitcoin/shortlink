import { Injectable, Logger } from '@nestjs/common';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Machine-readable kind, used by tests and logs (never contains the token). */
  kind: 'verify-email' | 'password-reset' | 'duplicate-signup';
}

/** ARCHITECTURE §4: dev logs mail, production sends it over SMTP (SmtpMailService). */
export abstract class MailService {
  /** Resolves when the mail is accepted for sending, which is not yet a delivery. */
  abstract send(message: MailMessage): Promise<void>;
}

@Injectable()
export class ConsoleMailService extends MailService {
  private readonly logger = new Logger('Mail');

  async send(m: MailMessage): Promise<void> {
    this.logger.log(`[${m.kind}] to=${m.to} subject="${m.subject}"\n${m.text}`);
  }
}

/** MAIL_PROVIDER=none. AuthService asks for no mail then; anything else is dropped, tokens unlogged. */
export class NoMailService extends MailService {
  private readonly logger = new Logger('Mail');

  async send(m: MailMessage): Promise<void> {
    this.logger.warn(`[${m.kind}] dropped: MAIL_PROVIDER=none`);
  }
}

/** Keeps mail in memory so tests can read the link. Never used in production (config refuses it). */
@Injectable()
export class InMemoryMailService extends MailService {
  readonly sent: MailMessage[] = [];

  async send(m: MailMessage): Promise<void> {
    this.sent.push(m);
  }

  lastTo(to: string, kind?: MailMessage['kind']): MailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.to === to && (!kind || m.kind === kind));
  }

  clear(): void {
    this.sent.length = 0;
  }
}
