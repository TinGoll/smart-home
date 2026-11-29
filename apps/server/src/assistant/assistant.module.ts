import { Module, ServiceUnavailableException } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module';
import { HomeSettingsModule } from '../home-settings/home-settings.module';
import { AssistantControlService } from './assistant-control.service';
import { AssistantController } from './assistant.controller';
import { ASSISTANT_PROVIDER, type AssistantProvider } from './assistant-provider';
import { AssistantService } from './assistant.service';
import { MockAssistantProvider } from './mock-assistant.provider';
import { OpenRouterAssistantProvider } from './openrouter-assistant.provider';

@Module({
  imports: [DevicesModule, HomeSettingsModule],
  controllers: [AssistantController],
  providers: [AssistantService, AssistantControlService, { provide: ASSISTANT_PROVIDER, useFactory: createAssistantProvider }],
  exports: [AssistantService, AssistantControlService],
})
export class AssistantModule {}

function createAssistantProvider(): AssistantProvider {
  const provider = process.env.ASSISTANT_PROVIDER ?? 'mock';
  if (provider === 'mock') return new MockAssistantProvider();
  if (provider === 'openrouter') return new OpenRouterAssistantProvider(process.env.OPENROUTER_API_KEY);
  return {
    interpret() {
      throw new ServiceUnavailableException('Неизвестное значение ASSISTANT_PROVIDER. Укажите mock или openrouter и перезапустите сервер.');
    },
  };
}
