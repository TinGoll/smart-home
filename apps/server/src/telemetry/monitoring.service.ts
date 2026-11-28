import { Injectable } from '@nestjs/common';
import type { MonitoringStatus } from '@smart-home/shared';
import { DataSource } from 'typeorm';
import { DevicesService } from '../devices/devices.service';
import { MqttService } from '../mqtt/mqtt.service';

@Injectable()
export class MonitoringService {
  constructor(
    private readonly mqtt: MqttService,
    private readonly devices: DevicesService,
    private readonly database: DataSource,
  ) {}

  async read(): Promise<MonitoringStatus> {
    const sqlite = await this.checkDatabase();
    const devices = this.devices.snapshot().devices;
    return {
      api: 'online',
      mqtt: this.mqtt.connected ? 'online' : 'offline',
      zigbee: this.devices.bridgeAvailability,
      sqlite,
      knownDevices: devices.length,
      onlineDevices: devices.filter(({ availability }) => availability === 'online').length,
      checkedAt: Date.now(),
    };
  }

  private async checkDatabase(): Promise<MonitoringStatus['sqlite']> {
    if (!this.database.isInitialized) return 'offline';
    try {
      await this.database.query('SELECT name FROM sqlite_schema LIMIT 1');
      return 'online';
    } catch {
      return 'offline';
    }
  }
}
