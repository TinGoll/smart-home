import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { DevicesModule } from '../devices/devices.module';
import { MqttModule } from '../mqtt/mqtt.module';
import { MonitoringService } from './monitoring.service';
import { TelemetryController } from './telemetry.controller';
import { TelemetryService } from './telemetry.service';

@Module({
  imports: [DatabaseModule, DevicesModule, MqttModule],
  controllers: [TelemetryController],
  providers: [MonitoringService, TelemetryService],
})
export class TelemetryModule {}
