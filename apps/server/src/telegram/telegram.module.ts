import { Module } from '@nestjs/common';
import { AssistantModule } from '../assistant/assistant.module';
import { DatabaseModule } from '../database/database.module';
import { TelegramApi } from './telegram-api';
import { TelegramBotService } from './telegram-bot.service';
import { TelegramLinkController } from './telegram-link.controller';
import { TelegramLinkService } from './telegram-link.service';

@Module({
  imports: [AssistantModule, DatabaseModule],
  controllers: [TelegramLinkController],
  providers: [TelegramApi, TelegramLinkService, TelegramBotService],
})
export class TelegramModule {}
