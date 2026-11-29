import { Controller, Delete, Get, Header, Headers, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import type { TelegramLinkCode, TelegramLinkStatus } from '@smart-home/shared';
import { LocalOriginGuard } from '../http/local-origin';
import { TelegramLinkService } from './telegram-link.service';

@Controller('api/assistant/telegram')
@UseGuards(LocalOriginGuard)
export class TelegramLinkController {
  constructor(private readonly links: TelegramLinkService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  status(@Headers('authorization') authorization: string | undefined): TelegramLinkStatus {
    return this.links.status(authorization);
  }

  @Post('code')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  issue(@Headers('authorization') authorization: string | undefined): TelegramLinkCode {
    return this.links.issue(authorization);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  revoke(@Headers('authorization') authorization: string | undefined): Promise<void> {
    return this.links.revoke(authorization);
  }
}
