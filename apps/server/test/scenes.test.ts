import 'reflect-metadata';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, jest } from '@jest/globals';
import { NestFactory } from '@nestjs/core';
import { MqttClient } from 'mqtt';
import { AppModule } from '../src/app.module';
import * as config from '../src/config';
import { DevicesService } from '../src/devices/devices.service';
import { ScenesService } from '../src/scenes/scenes.service';

it('persists scene actions across a restart and enforces the storage limit', async () => {
  using connect = jest.spyOn(MqttClient.prototype, 'connect').mockReturnThis();
  using end = jest.spyOn(MqttClient.prototype, 'endAsync').mockResolvedValue(undefined);
  using validate = jest.spyOn(DevicesService.prototype, 'validatePowerAction').mockImplementation(() => {});
  const directory = await mkdtemp(join(tmpdir(), 'smart-home-scenes-'));
  const file = join(directory, 'scenes.sqlite');
  using database = jest.spyOn(config, 'readSqlitePath').mockReturnValue(file);
  const start = () => NestFactory.createApplicationContext(AppModule, { logger: false, abortOnError: false });
  const action = { deviceId: '0x0200000000000001', value: 'OFF' } as const;
  try {
    const first = await start();
    const expected = [];
    try {
      const scenes = first.get(ScenesService);
      for (let index = 0; index < 32; index++) {
        expected.push(await scenes.create({ name: String(index).padStart(2, '0'), actions: [action] }));
      }
      await expect(scenes.create({ name: 'Extra scene', actions: [action] })).rejects.toThrow('Scene limit reached');
    } finally {
      await first.close();
    }

    const second = await start();
    try {
      expect(await second.get(ScenesService).list()).toEqual(expected);
    } finally {
      await second.close();
    }
    expect(connect).toHaveBeenCalledTimes(2);
    expect(end).toHaveBeenCalledTimes(2);
    expect(validate).toHaveBeenCalledWith(action);
    expect(database).toHaveBeenCalledTimes(2);
  } finally {
    await Promise.all([file, file + '-wal', file + '-shm', file + '-journal'].map((path) => rm(path, { force: true })));
    await rmdir(directory);
  }
});
