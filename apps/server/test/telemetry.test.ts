import 'reflect-metadata';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, jest } from '@jest/globals';
import { NestFactory } from '@nestjs/core';
import { MqttClient } from 'mqtt';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import * as config from '../src/config';
import { MonitoringService } from '../src/telemetry/monitoring.service';
import { TelemetryService } from '../src/telemetry/telemetry.service';
import { temperatureSampleEntity } from '../src/telemetry/temperature-sample.entity';

it('restores archived readings, purges expired rows on restart and caps the SQLite table', async () => {
  using connect = jest.spyOn(MqttClient.prototype, 'connect').mockReturnThis();
  using end = jest.spyOn(MqttClient.prototype, 'endAsync').mockResolvedValue(undefined);
  const directory = await mkdtemp(join(tmpdir(), 'smart-home-telemetry-'));
  const file = join(directory, 'telemetry.sqlite');
  using path = jest.spyOn(config, 'readSqlitePath').mockReturnValue(file);
  const start = () => NestFactory.createApplicationContext(AppModule, { logger: false, abortOnError: false });
  const now = Date.parse('2026-11-28T13:00:00Z');
  using clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const dayMs = 24 * 60 * 60_000;
  const old = { deviceId: '0x0200000000000001', friendlyName: 'old_sensor', recordedAt: now - 8 * dayMs, celsius: 18 };
  const latest = { deviceId: '0x0200000000000002', friendlyName: 'saved_sensor', recordedAt: now - dayMs, celsius: 19 };
  try {
    const first = await start();
    try {
      await first.get(DataSource).getRepository(temperatureSampleEntity).insert([old, latest]);
      expect(await first.get(TelemetryService).read({ range: 'week' })).toMatchObject({
        sensors: [{ id: latest.deviceId, friendlyName: latest.friendlyName }],
      });
    } finally {
      await first.close();
    }
    const second = await start();
    try {
      const database = second.get(DataSource);
      const repository = database.getRepository(temperatureSampleEntity);
      expect(await second.get(TelemetryService).read({ range: 'week' })).toMatchObject({
        sensors: [{ id: latest.deviceId, friendlyName: latest.friendlyName }],
        points: [{ recordedAt: latest.recordedAt, celsius: latest.celsius }],
      });
      expect(await repository.count()).toBe(1);
      await database.query(
        `WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM ids WHERE n < 20005)
         INSERT INTO temperature_samples (device_id, friendly_name, recorded_at, celsius)
         SELECT ?, ?, ? + n, 23 FROM ids`,
        [latest.deviceId, latest.friendlyName, now - 60_000],
      );
      expect(await repository.count()).toBe(20_000);
      expect(await repository.countBy({ recordedAt: latest.recordedAt })).toBe(0);

      using query = jest.spyOn(database, 'query').mockRejectedValueOnce(new Error('Database unavailable'));
      expect(await second.get(MonitoringService).read()).toMatchObject({ api: 'online', sqlite: 'offline' });
      expect(query).toHaveBeenCalledTimes(1);
    } finally {
      await second.close();
    }
    expect(connect).toHaveBeenCalledTimes(2);
    expect(end).toHaveBeenCalledTimes(2);
    expect(path).toHaveBeenCalledTimes(2);
    expect(clock).toHaveBeenCalled();
  } finally {
    await Promise.all([file, file + '-wal', file + '-shm', file + '-journal'].map((name) => rm(name, { force: true })));
    await rmdir(directory);
  }
});
