import {
  BadRequestException, Body, Controller, Delete, Header, Headers, HttpCode, HttpStatus,
  Param, ParseUUIDPipe, Post, UseGuards, type PipeTransform,
} from '@nestjs/common';
import type { AssistantActionResult, AssistantDecision, AssistantMessage, AssistantOperatorSession, AssistantReply } from '@smart-home/shared';
import { LocalOriginGuard } from '../http/local-origin';
import { AssistantControlService, isOperatorToken } from './assistant-control.service';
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

class AssistantOperatorTokenPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    if (typeof value !== 'object' || value === null || !('token' in value) || Object.keys(value).length !== 1
        || !isOperatorToken(value.token)) {
      throw new BadRequestException('Invalid operator token format');
    }
    return value.token;
  }
}

class AssistantDecisionPipe implements PipeTransform<unknown, AssistantDecision> {
  transform(value: unknown): AssistantDecision {
    if (typeof value !== 'object' || value === null || !('decision' in value) || Object.keys(value).length !== 1
        || (value.decision !== 'confirm' && value.decision !== 'cancel')) {
      throw new BadRequestException('Expected confirm or cancel');
    }
    return value.decision;
  }
}

@Controller('api/assistant')
@UseGuards(LocalOriginGuard)
export class AssistantController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly control: AssistantControlService,
  ) {}

  @Post('messages')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  reply(
    @Body(AssistantMessagePipe) { message }: AssistantMessage,
    @Headers('authorization') authorization: string | undefined,
  ): Promise<AssistantReply> {
    return this.assistant.reply(message, authorization);
  }

  @Post('session')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  login(@Body(AssistantOperatorTokenPipe) token: string): AssistantOperatorSession {
    return this.control.login(token);
  }

  @Delete('session')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  logout(@Headers('authorization') authorization: string | undefined): void {
    this.control.logout(authorization);
  }

  @Post('confirmations/:id')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  decide(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body(AssistantDecisionPipe) decision: AssistantDecision,
    @Headers('authorization') authorization: string | undefined,
  ): Promise<AssistantActionResult> {
    return this.control.decide(authorization, id, decision);
  }
}
