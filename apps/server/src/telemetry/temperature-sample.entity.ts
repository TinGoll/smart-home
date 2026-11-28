import type { TemperaturePoint } from '@smart-home/shared';
import { EntitySchema } from 'typeorm';

export const temperatureSampleEntity = new EntitySchema<TemperaturePoint & {
  id: number;
  deviceId: string;
  friendlyName: string;
}>({
  name: 'TemperatureSample',
  tableName: 'temperature_samples',
  columns: {
    id: { type: Number, primary: true, generated: 'increment' },
    deviceId: { name: 'device_id', type: String },
    friendlyName: { name: 'friendly_name', type: String },
    recordedAt: { name: 'recorded_at', type: Number },
    celsius: { type: 'real' },
  },
});
