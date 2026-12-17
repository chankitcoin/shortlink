import { Module } from '@nestjs/common';
import { LinksModule } from '../links/links.module';
import { SafetyRecheckJob } from './safety-recheck.job';

/** Scheduled background jobs. Runs in the API process unless WORKER=off. */
@Module({
  imports: [LinksModule],
  providers: [SafetyRecheckJob],
  exports: [SafetyRecheckJob],
})
export class JobsModule {}
