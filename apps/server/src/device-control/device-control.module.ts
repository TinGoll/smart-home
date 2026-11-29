import { Module } from '@nestjs/common';
import { AssistantModule } from '../assistant/assistant.module';
import { DevicesModule } from '../devices/devices.module';
import { HomeSettingsModule } from '../home-settings/home-settings.module';
import { DeviceControlController } from './device-control.controller';

@Module({
  imports: [DevicesModule, HomeSettingsModule, AssistantModule],
  controllers: [DeviceControlController],
})
export class DeviceControlModule {}
