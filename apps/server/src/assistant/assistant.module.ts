import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module';
import { HomeSettingsModule } from '../home-settings/home-settings.module';
import { AssistantControlService } from './assistant-control.service';
import { AssistantController } from './assistant.controller';
import { ASSISTANT_PROVIDER } from './assistant-provider';
import { AssistantService } from './assistant.service';
import { MockAssistantProvider } from './mock-assistant.provider';

@Module({
  imports: [DevicesModule, HomeSettingsModule],
  controllers: [AssistantController],
  providers: [AssistantService, AssistantControlService, { provide: ASSISTANT_PROVIDER, useClass: MockAssistantProvider }],
})
export class AssistantModule {}
