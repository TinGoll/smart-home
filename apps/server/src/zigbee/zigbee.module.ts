import { Module } from '@nestjs/common';
import { MqttModule } from '../mqtt/mqtt.module';
import { ZigbeeService } from './zigbee.service';

@Module({ imports: [MqttModule], providers: [ZigbeeService], exports: [ZigbeeService] })
export class ZigbeeModule {}
