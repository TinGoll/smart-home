import type { DashboardPreferences, DevicePreferences, Room } from '@smart-home/shared';
import { EntitySchema } from 'typeorm';

export const roomEntity = new EntitySchema<Room & { nameKey: string }>({
  name: 'Room',
  tableName: 'rooms',
  columns: {
    id: { type: String, primary: true },
    name: { type: String },
    nameKey: { name: 'name_key', type: String, unique: true },
  },
});

export const devicePreferencesEntity = new EntitySchema<DevicePreferences & { deviceId: string }>({
  name: 'DevicePreferences',
  tableName: 'device_preferences',
  columns: {
    deviceId: { name: 'device_id', type: String, primary: true },
    displayName: { name: 'display_name', type: String, nullable: true },
    roomId: { name: 'room_id', type: String, nullable: true },
  },
  foreignKeys: [{
    target: 'Room',
    columnNames: ['roomId'],
    referencedColumnNames: ['id'],
    onDelete: 'SET NULL',
  }],
  indices: [{ columns: ['roomId'] }],
});

export const dashboardPreferencesEntity = new EntitySchema<DashboardPreferences & { id: number }>({
  name: 'DashboardPreferences',
  tableName: 'dashboard_preferences',
  columns: {
    id: { type: Number, primary: true },
    showOfflineDevices: { name: 'show_offline_devices', type: Boolean, default: true },
  },
});
