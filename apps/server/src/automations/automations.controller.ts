import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import type { AutomationDraft, AutomationRule, AutomationsView } from '@smart-home/shared';
import { AutomationDraftPipe, AutomationEnabledPipe } from './automations.pipes';
import { AutomationsService } from './automations.service';

const ruleIdPipe = new ParseUUIDPipe({ version: '4' });

@Controller('api/automations')
export class AutomationsController {
  constructor(private readonly automations: AutomationsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read(): Promise<AutomationsView> {
    return this.automations.read();
  }

  @Post()
  create(@Body(AutomationDraftPipe) draft: AutomationDraft): Promise<AutomationRule> {
    return this.automations.create(draft);
  }

  @Put(':id/enabled')
  @HttpCode(HttpStatus.NO_CONTENT)
  setEnabled(@Param('id', ruleIdPipe) id: string, @Body(AutomationEnabledPipe) enabled: boolean): Promise<void> {
    return this.automations.setEnabled(id.toLowerCase(), enabled);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(@Param('id', ruleIdPipe) id: string): Promise<void> {
    return this.automations.delete(id.toLowerCase());
  }
}
