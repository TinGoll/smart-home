import { Module } from '@nestjs/common';
import { readAutomationTimeZone } from '../config';
import { DatabaseModule } from '../database/database.module';
import { DevicesModule } from '../devices/devices.module';
import { AUTOMATION_TIME_ZONE } from './automation-triggers';
import { AutomationsController } from './automations.controller';
import { AutomationsRepository } from './automations.repository';
import { AutomationsService } from './automations.service';

@Module({
  imports: [DatabaseModule, DevicesModule],
  controllers: [AutomationsController],
  providers: [
    AutomationsService,
    AutomationsRepository,
    { provide: AUTOMATION_TIME_ZONE, useFactory: () => readAutomationTimeZone(process.env.AUTOMATIONS_TIME_ZONE) },
  ],
})
export class AutomationsModule {}
