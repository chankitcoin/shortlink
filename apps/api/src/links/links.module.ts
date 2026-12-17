import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { LinksController } from './links.controller';
import { LinksService } from './links.service';
import { LinkSafetyRecheckService } from './link-safety-recheck.service';
import { BlockedDomainsService } from './url-safety/blocked-domains.service';
import { DnsResolver, SystemDnsResolver } from './url-safety/dns-resolver';
import { safeBrowsingProvider } from './url-safety/safe-browsing';
import { UrlValidatorService } from './url-safety/url-validator.service';

@Module({
  imports: [AuthModule],
  controllers: [LinksController],
  providers: [
    LinksService,
    LinkSafetyRecheckService,
    UrlValidatorService,
    BlockedDomainsService,
    { provide: DnsResolver, useClass: SystemDnsResolver },
    safeBrowsingProvider,
  ],
  exports: [BlockedDomainsService, LinksService, LinkSafetyRecheckService, UrlValidatorService],
})
export class LinksModule {}
