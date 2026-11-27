import { Module } from '@nestjs/common';
import { connect, MqttClient } from 'mqtt';
import { readMqttPort } from '../config';
import { MqttService } from './mqtt.service';

@Module({
  providers: [
    {
      provide: MqttClient,
      useFactory: () => connect({
        protocol: 'mqtt',
        hostname: '127.0.0.1',
        port: readMqttPort(process.env.MQTT_PORT),
        manualConnect: true,
        clean: true,
        connectTimeout: 5_000,
        reconnectPeriod: 2_000,
        resubscribe: true,
        queueQoSZero: false,
      }),
    },
    MqttService,
  ],
  exports: [MqttService],
})
export class MqttModule {}
