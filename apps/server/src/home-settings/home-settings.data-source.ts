import type { DashboardPreferences, DevicePreferences, Room } from '@smart-home/shared';
import { DataSource, EntitySchema } from 'typeorm';
import { CreateHomeSettings1795824000000 } from './migrations/1795824000000-create-home-settings';
import { PruneRoomAssignments1795824000001 } from './migrations/1795824000001-prune-room-assignments';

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

export function createHomeSettingsDataSource(database: string): DataSource {
  return new DataSource({
    type: 'better-sqlite3',
    database,
    enableWAL: true,
    timeout: 1_000,
    entities: [roomEntity, devicePreferencesEntity, dashboardPreferencesEntity],
    migrations: [CreateHomeSettings1795824000000, PruneRoomAssignments1795824000001],
    migrationsRun: true,
    synchronize: false,
  });
}
