import { Module } from '@nestjs/common';
import { AutomationsModule } from './automations/automations.module';
import { DevicesModule } from './devices/devices.module';
import { HealthController } from './health.controller';
import { HomeSettingsModule } from './home-settings/home-settings.module';

@Module({ imports: [DevicesModule, HomeSettingsModule, AutomationsModule], controllers: [HealthController] })
export class AppModule {}
