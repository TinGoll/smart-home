import { randomUUID } from 'node:crypto';
import {
  ConflictException, Injectable, NotFoundException, type OnModuleDestroy, type OnModuleInit,
} from '@nestjs/common';
import type { DashboardPreferences, DevicePreferences, HomeSettings, Room } from '@smart-home/shared';
import { DataSource, QueryFailedError } from 'typeorm';
import { dashboardPreferencesEntity, devicePreferencesEntity, roomEntity } from './home-settings.data-source';

@Injectable()
export class HomeSettingsService implements OnModuleInit, OnModuleDestroy {
  constructor(private readonly database: DataSource) {}

  async onModuleInit(): Promise<void> {
    await this.database.initialize();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.database.isInitialized) await this.database.destroy();
  }

  async read(): Promise<HomeSettings> {
    const [rooms, devicePreferences, dashboard] = await Promise.all([
      this.database.getRepository(roomEntity).find({ select: { id: true, name: true }, order: { nameKey: 'ASC' } }),
      this.database.getRepository(devicePreferencesEntity).find({ order: { deviceId: 'ASC' } }),
      this.database.getRepository(dashboardPreferencesEntity).findOneByOrFail({ id: 1 }),
    ]);
    return {
      rooms: rooms.map(({ id, name }) => ({ id, name })),
      devicePreferences,
      dashboard: { showOfflineDevices: dashboard.showOfflineDevices },
    };
  }

  async createRoom(name: string): Promise<Room> {
    const id = randomUUID();
    try {
      await this.database.getRepository(roomEntity).insert({ id, name, nameKey: name.toLowerCase() });
    } catch (error) {
      rethrowRoomNameError(error);
    }
    return { id, name };
  }

  async renameRoom(id: string, name: string): Promise<void> {
    try {
      const result = await this.database.getRepository(roomEntity).update(id, { name, nameKey: name.toLowerCase() });
      if (result.affected === 0) throw new NotFoundException('Room not found');
    } catch (error) {
      rethrowRoomNameError(error);
    }
  }

  async deleteRoom(id: string): Promise<void> {
    const result = await this.database.getRepository(roomEntity).delete(id);
    if (result.affected === 0) throw new NotFoundException('Room not found');
  }

  async saveDevicePreferences(deviceId: string, preferences: DevicePreferences): Promise<void> {
    const repository = this.database.getRepository(devicePreferencesEntity);
    if (preferences.displayName === null && preferences.roomId === null) {
      await repository.delete(deviceId);
      return;
    }
    try {
      await repository.upsert({ deviceId, ...preferences }, ['deviceId']);
    } catch (error) {
      if (isSqliteError(error, 'SQLITE_CONSTRAINT_FOREIGNKEY')) throw new NotFoundException('Room not found');
      throw error;
    }
  }

  async saveDashboardPreferences(preferences: DashboardPreferences): Promise<void> {
    await this.database.getRepository(dashboardPreferencesEntity).update(1, preferences);
  }
}

function rethrowRoomNameError(error: unknown): never {
  if (isSqliteError(error, 'SQLITE_CONSTRAINT_UNIQUE')) throw new ConflictException('Room name already exists');
  throw error;
}

function isSqliteError(error: unknown, code: string): boolean {
  return error instanceof QueryFailedError && 'code' in error.driverError && error.driverError.code === code;
}
