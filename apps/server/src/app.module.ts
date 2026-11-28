import { Module } from '@nestjs/common';
import { AssistantModule } from './assistant/assistant.module';
import { AutomationsModule } from './automations/automations.module';
import { DevicesModule } from './devices/devices.module';
import { HealthController } from './health.controller';
import { HomeSettingsModule } from './home-settings/home-settings.module';
import { ScenesModule } from './scenes/scenes.module';
import { TelemetryModule } from './telemetry/telemetry.module';

@Module({
  imports: [DevicesModule, HomeSettingsModule, AutomationsModule, ScenesModule, TelemetryModule, AssistantModule],
  controllers: [HealthController],
})
export class AppModule {}
