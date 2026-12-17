import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/app-config';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Machine-readable kind, used by tests and logs (never contains the token). */
  kind: 'verify-email' | 'password-reset' | 'duplicate-signup';
}

/** ARCHITECTURE §4: dev logs mail, prod uses a provider the user approves later. */
export abstract class MailService {
  abstract send(message: MailMessage): Promise<void>;
}

@Injectable()
export class ConsoleMailService extends MailService {
  private readonly logger = new Logger('Mail');

  async send(m: MailMessage): Promise<void> {
    this.logger.log(`[${m.kind}] to=${m.to} subject="${m.subject}"\n${m.text}`);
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

@Global()
@Module({
  providers: [
    ConsoleMailService,
    InMemoryMailService,
    {
      provide: MailService,
      inject: [APP_CONFIG, ConsoleMailService, InMemoryMailService],
      useFactory: (c: AppConfig, consoleMail: ConsoleMailService, memory: InMemoryMailService) =>
        c.mailProvider === 'memory' ? memory : consoleMail,
    },
  ],
  exports: [MailService, InMemoryMailService],
})
export class MailModule {}
