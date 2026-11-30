import { Logger, Module, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { DevicesModule } from '../devices/devices.module';
import { HomeSettingsModule } from '../home-settings/home-settings.module';
import { AssistantControlService } from './assistant-control.service';
import { AssistantMemoryService } from './assistant-memory.service';
import { AssistantController } from './assistant.controller';
import { ASSISTANT_PROVIDER, type AssistantProvider } from './assistant-provider';
import { AssistantService } from './assistant.service';
import { MockAssistantProvider } from './mock-assistant.provider';
import { OpenRouterAssistantProvider } from './openrouter-assistant.provider';

@Module({
  imports: [DevicesModule, HomeSettingsModule, DatabaseModule],
  controllers: [AssistantController],
  providers: [
    AssistantService, AssistantControlService, AssistantMemoryService,
    { provide: ASSISTANT_PROVIDER, useFactory: createAssistantProvider },
  ],
  exports: [AssistantService, AssistantControlService],
})
export class AssistantModule {}

function createAssistantProvider(): AssistantProvider {
  const provider = process.env.ASSISTANT_PROVIDER ?? 'mock';
  if (provider === 'mock') return new MockAssistantProvider();
  if (provider === 'openrouter') {
    const includePreferences = process.env.ASSISTANT_MEMORY_OPENROUTER;
    if (includePreferences !== undefined && includePreferences !== 'true' && includePreferences !== 'false') {
      new Logger(AssistantModule.name).warn('ASSISTANT_MEMORY_OPENROUTER must be true or false. Sending memory to OpenRouter is disabled.');
    }
    return new OpenRouterAssistantProvider(process.env.OPENROUTER_API_KEY, includePreferences === 'true');
  }
  return {
    interpret() {
      throw new ServiceUnavailableException('Неизвестное значение ASSISTANT_PROVIDER. Укажите mock или openrouter и перезапустите сервер.');
    },
  };
}
