import { Controller, Get, Header, Param, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { AuthUser, CurrentUser } from '../common/request-context';
import { StatsRangeQuery } from './stats.dto';
import { StatsService } from './stats.service';

/** Owner-only stats. Another user's, deleted or malformed link id → 404 NOT_FOUND. */
@Controller()
@UseGuards(JwtAuthGuard)
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Get('stats/overview')
  @Header('Cache-Control', 'private, no-store')
  overview(@CurrentUser() user: AuthUser, @Query() q: StatsRangeQuery) {
    return this.stats.overview(user.id, q.from, q.to);
  }

  @Get('links/:id/stats')
  @Header('Cache-Control', 'private, no-store')
  linkStats(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query() q: StatsRangeQuery) {
    return this.stats.linkStats(user.id, id, q.from, q.to);
  }
}
