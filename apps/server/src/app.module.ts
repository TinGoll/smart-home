import { Module } from '@nestjs/common';
import { DevicesModule } from './devices/devices.module';
import { HealthController } from './health.controller';
import { HomeSettingsModule } from './home-settings/home-settings.module';

@Module({ imports: [DevicesModule, HomeSettingsModule], controllers: [HealthController] })
export class AppModule {}
