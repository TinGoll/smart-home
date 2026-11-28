import { Module } from '@nestjs/common';
import { ZigbeeModule } from '../zigbee/zigbee.module';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';
import { DevicesSocket } from './devices.socket';

@Module({
  imports: [ZigbeeModule],
  controllers: [DevicesController],
  providers: [DevicesService, DevicesSocket],
  exports: [DevicesService],
})
export class DevicesModule {}
