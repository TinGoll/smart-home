import 'reflect-metadata';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, jest } from '@jest/globals';
import { NestFactory } from '@nestjs/core';
import { MqttClient } from 'mqtt';
import { AppModule } from '../src/app.module';
import * as config from '../src/config';

const deviceId = '0x0200000000000001';
const assignmentOnlyDeviceId = '0x0200000000000002';
const missingRoom = '12345678-1234-4234-8234-123456789abc';

async function startServer() {
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  try {
    await app.listen(0, '127.0.0.1');
    const base = new URL('/home-settings', await app.getUrl()).href;
    return {
      close: () => app.close(),
      read: async (): Promise<unknown> => {
        const response = await fetch(base);
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('no-store');
        return response.json();
      },
      write: (method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) =>
        fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    };
  } catch (error) {
    await app.close();
    throw error;
  }
}

it('migrates SQLite, validates edits, restores settings on restart and unassigns a deleted room', async () => {
  using connect = jest.spyOn(MqttClient.prototype, 'connect').mockReturnThis();
  using end = jest.spyOn(MqttClient.prototype, 'endAsync').mockResolvedValue(undefined);
  const directory = await mkdtemp(join(tmpdir(), 'smart-home-settings-'));
  const file = join(directory, 'home.sqlite');
  using database = jest.spyOn(config, 'readSqlitePath').mockReturnValue(file);
  try {
    const before = await startServer();
    let roomId: string;
    try {
      expect(await before.read()).toEqual({
        rooms: [], devicePreferences: [], dashboard: { showOfflineDevices: true },
      });
      expect((await before.write('POST', '/rooms', { name: ' ' })).status).toBe(400);
      expect((await before.write('POST', '/rooms', { name: 'a'.repeat(61) })).status).toBe(400);
      expect((await before.write('PUT', '/dashboard', { showOfflineDevices: 'false' })).status).toBe(400);
      expect((await before.write('PUT', '/devices/invalid', { displayName: null, roomId: null })).status).toBe(400);
      expect((await before.write('PUT', '/devices/' + deviceId, { displayName: null, roomId: missingRoom })).status)
        .toBe(404);

      const created = await before.write('POST', '/rooms', { name: '  Кухня  ' });
      expect(created.status).toBe(201);
      const room: unknown = await created.json();
      if (typeof room !== 'object' || room === null || !('id' in room) || typeof room.id !== 'string') {
        throw new Error('Expected a room ID');
      }
      roomId = room.id;
      expect((await before.write('POST', '/rooms', { name: 'кухня' })).status).toBe(409);
      expect((await before.write('PUT', '/rooms/' + missingRoom, { name: 'Столовая' })).status).toBe(404);
      expect((await before.write('PUT', '/rooms/' + roomId, { name: 'Столовая' })).status).toBe(204);
      expect((await before.write('PUT', '/devices/' + deviceId, { displayName: 'Люстра', roomId })).status).toBe(204);
      expect((await before.write('PUT', '/devices/' + assignmentOnlyDeviceId, { displayName: null, roomId })).status)
        .toBe(204);
      expect((await before.write('PUT', '/dashboard', { showOfflineDevices: false })).status).toBe(204);
    } finally {
      await before.close();
    }

    const after = await startServer();
    try {
      expect(await after.read()).toEqual({
        rooms: [{ id: roomId, name: 'Столовая' }],
        devicePreferences: [
          { deviceId, displayName: 'Люстра', roomId },
          { deviceId: assignmentOnlyDeviceId, displayName: null, roomId },
        ],
        dashboard: { showOfflineDevices: false },
      });
      expect((await after.write('DELETE', '/rooms/' + roomId)).status).toBe(204);
      expect(await after.read()).toEqual({
        rooms: [],
        devicePreferences: [{ deviceId, displayName: 'Люстра', roomId: null }],
        dashboard: { showOfflineDevices: false },
      });
      expect((await after.write('PUT', '/devices/' + deviceId, { displayName: null, roomId: null })).status).toBe(204);
      expect(await after.read()).toMatchObject({ devicePreferences: [] });
      expect((await after.write('DELETE', '/rooms/' + roomId)).status).toBe(404);
    } finally {
      await after.close();
    }
    expect(connect).toHaveBeenCalledTimes(2);
    expect(end).toHaveBeenCalledTimes(2);
    expect(database).toHaveBeenCalledTimes(2);
  } finally {
    await Promise.all([file, file + '-wal', file + '-shm', file + '-journal'].map((path) => rm(path, { force: true })));
    await rmdir(directory);
  }
});
