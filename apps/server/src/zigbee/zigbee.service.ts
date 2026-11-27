import { Injectable, Logger } from '@nestjs/common';
import type { SwitchState } from '../devices/device';
import { MqttService } from '../mqtt/mqtt.service';
import { baseTopic, readZigbeeMessage, type ZigbeeEvent } from './zigbee.messages';

@Injectable()
export class ZigbeeService {
  private readonly logger = new Logger(ZigbeeService.name);

  constructor(private readonly mqtt: MqttService) {}

  observe(handler: (event: ZigbeeEvent) => void): () => void {
    const removeMessage = this.mqtt.onMessage((topic, payload, retained) => {
      const event = readZigbeeMessage(topic, payload, retained);
      if (event) handler(event);
    });
    const removeConnection = this.mqtt.onConnectionChange((connected) => {
      handler({ type: 'connection', connected });
      if (connected) {
        void this.mqtt.subscribe(`${baseTopic}/#`).catch(() => {
          if (this.mqtt.connected) this.logger.warn('Zigbee2MQTT subscription failed');
        });
      }
    });
    return () => {
      removeMessage();
      removeConnection();
    };
  }

  setState(friendlyName: string, state: SwitchState): Promise<void> {
    return this.mqtt.publish(`${baseTopic}/${friendlyName}/set`, JSON.stringify({ state }));
  }
}
