import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * `from`/`to`: Asia/Bangkok dates (YYYY-MM-DD), both included. Only the type is checked here, so
 * `from[$ne]=` is 400 at once; format, real date, order and length are checked in
 * StatsService.range, after the link ownership check (another user's link is 404 whatever the query).
 */
export class StatsRangeQuery {
  @IsOptional()
  @IsString()
  @MaxLength(10)
  from?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  to?: string;
}
