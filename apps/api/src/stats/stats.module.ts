import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { StatsController } from './stats.controller';
import { StatsRollupService } from './stats-rollup.service';
import { StatsService } from './stats.service';

@Module({
  imports: [AuthModule],
  controllers: [StatsController],
  providers: [StatsService, StatsRollupService],
  exports: [StatsService, StatsRollupService],
})
export class StatsModule {}
