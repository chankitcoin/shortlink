import { Module } from '@nestjs/common';
import { LinksModule } from '../links/links.module';
import { StatsModule } from '../stats/stats.module';
import { SafetyRecheckJob } from './safety-recheck.job';
import { StatsRollupJob } from './stats-rollup.job';

/** Scheduled background jobs. Runs in the API process unless WORKER=off. */
@Module({
  imports: [LinksModule, StatsModule],
  providers: [SafetyRecheckJob, StatsRollupJob],
  exports: [SafetyRecheckJob, StatsRollupJob],
})
export class JobsModule {}
