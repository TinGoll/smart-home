import {
  BadRequestException, Body, Controller, Header, HttpCode, HttpStatus, Post, UseGuards, type PipeTransform,
} from '@nestjs/common';
import type { AssistantMessage, AssistantReply } from '@smart-home/shared';
import { LocalOriginGuard } from '../http/local-origin';
import { AssistantService } from './assistant.service';

class AssistantMessagePipe implements PipeTransform<unknown, AssistantMessage> {
  transform(value: unknown): AssistantMessage {
    if (typeof value !== 'object' || value === null || !('message' in value) || typeof value.message !== 'string'
        || Object.keys(value).length !== 1 || value.message.length > 500 || !value.message.trim()) {
      throw new BadRequestException('Expected a message of 1 to 500 characters');
    }
    return { message: value.message.trim() };
  }
}

@Controller('api/assistant')
@UseGuards(LocalOriginGuard)
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Post('messages')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  reply(@Body(AssistantMessagePipe) { message }: AssistantMessage): Promise<AssistantReply> {
    return this.assistant.reply(message);
  }
}
