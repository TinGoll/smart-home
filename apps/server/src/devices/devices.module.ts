import { Module } from '@nestjs/common';
import { ZigbeeModule } from '../zigbee/zigbee.module';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';

@Module({ imports: [ZigbeeModule], controllers: [DevicesController], providers: [DevicesService] })
export class DevicesModule {}
