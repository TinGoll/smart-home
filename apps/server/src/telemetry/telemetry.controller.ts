import { Controller, Get, Header, Query } from '@nestjs/common';
import type { MonitoringStatus, TemperatureHistory } from '@smart-home/shared';
import { MonitoringService } from './monitoring.service';
import { TelemetryQueryPipe, type TelemetryQuery } from './telemetry-query.pipe';
import { TelemetryService } from './telemetry.service';

@Controller('api')
export class TelemetryController {
  constructor(private readonly telemetry: TelemetryService, private readonly monitoring: MonitoringService) {}

  @Get('telemetry')
  @Header('Cache-Control', 'no-store')
  history(@Query(TelemetryQueryPipe) query: TelemetryQuery): Promise<TemperatureHistory> {
    return this.telemetry.read(query);
  }

  @Get('monitoring')
  @Header('Cache-Control', 'no-store')
  status(): Promise<MonitoringStatus> {
    return this.monitoring.read();
  }
}
