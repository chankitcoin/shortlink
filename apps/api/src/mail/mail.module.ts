import { Global, Logger, Module } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import {
  ConsoleMailService,
  InMemoryMailService,
  MailService,
  NoMailService,
} from './mail.service';
import { SmtpMailService } from './smtp-mail.service';

@Global()
@Module({
  providers: [
    ConsoleMailService,
    InMemoryMailService,
    {
      provide: MailService,
      inject: [APP_CONFIG, ConsoleMailService, InMemoryMailService],
      useFactory: (c: AppConfig, consoleMail: ConsoleMailService, memory: InMemoryMailService) => {
        if (c.smtp) return new SmtpMailService(c.smtp);
        if (c.mailProvider === 'none') return new NoMailService();
        if (c.mailProvider === 'memory') return memory;
        if (c.isProduction) {
          new Logger('Mail').warn(
            'MAIL_PROVIDER=console writes sign-in links to the log: not for real users',
          );
        }
        return consoleMail;
      },
    },
  ],
  exports: [MailService, InMemoryMailService],
})
export class MailModule {}
