import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { EmailVerifiedGuard, JwtAuthGuard } from '../auth/guards';
import { AuthUser, ClientIp, CurrentUser } from '../common/request-context';
import { CreateLinkDto, ListLinksQuery, QrQuery, UpdateLinkDto } from './dto/link.dto';
import { LinksService } from './links.service';

/**
 * `:id` is passed through as an opaque string; anything that is not one of the caller's own
 * link ids (malformed, another user's, deleted) is 404 NOT_FOUND.
 */
@Controller('links')
@UseGuards(JwtAuthGuard)
export class LinksController {
  constructor(private readonly links: LinksService) {}

  @Post()
  @UseGuards(EmailVerifiedGuard)
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateLinkDto, @ClientIp() ip: string) {
    return { link: await this.links.create(user.id, dto, ip) };
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: ListLinksQuery) {
    return this.links.list(user.id, query);
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { link: await this.links.get(user.id, id) };
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateLinkDto,
    @ClientIp() ip: string,
  ) {
    return { link: await this.links.update(user.id, id, dto, ip) };
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<void> {
    await this.links.remove(user.id, id);
  }

  @Get(':id/qr')
  async qr(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query() query: QrQuery,
    @Res() res: Response,
  ): Promise<void> {
    const image = await this.links.qr(user.id, id, query.format);
    res
      .status(200)
      .type(query.format === 'svg' ? 'image/svg+xml' : 'image/png')
      .set('Cache-Control', 'private, max-age=300')
      .set('Content-Disposition', `inline; filename="qr.${query.format}"`)
      .send(image);
  }
}
