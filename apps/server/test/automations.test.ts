import 'reflect-metadata';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, jest } from '@jest/globals';
import { NestFactory } from '@nestjs/core';
import { MqttClient } from 'mqtt';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { automationRunEntity } from '../src/automations/automations.entities';
import { AutomationsRepository } from '../src/automations/automations.repository';
import { AutomationsService } from '../src/automations/automations.service';
import { createScheduleFormatter, crossesThreshold, readScheduleSlot } from '../src/automations/automation-triggers';
import * as config from '../src/config';

const lampId = '0x0200000000000001';

it('maps a repeated daylight-saving hour to the same date and hour', () => {
  const format = createScheduleFormatter('America/New_York');
  const early = readScheduleSlot(format, Date.parse('2026-11-01T05:30:00Z'));
  expect(early).toEqual({ date: '2026-11-01', time: '01:30' });
  expect(readScheduleSlot(format, Date.parse('2026-11-01T06:30:00Z'))).toEqual(early);
  expect(crossesThreshold(22, 20, 'below', 22)).toBe(true);
  expect(crossesThreshold(21, 20, 'below', 22)).toBe(false);
  expect(crossesThreshold(23, 22, 'below', 22)).toBe(false);
});

it('deduplicates a daily action across a restart and bounds the persistent journal', async () => {
  using connect = jest.spyOn(MqttClient.prototype, 'connect').mockReturnThis();
  using end = jest.spyOn(MqttClient.prototype, 'endAsync').mockResolvedValue(undefined);
  using subscribe = jest.spyOn(MqttClient.prototype, 'subscribeAsync').mockResolvedValue([]);
  using publish = jest.spyOn(MqttClient.prototype, 'publishAsync').mockResolvedValue(undefined);
  using zone = jest.spyOn(config, 'readAutomationTimeZone').mockReturnValue('Europe/Moscow');
  const directory = await mkdtemp(join(tmpdir(), 'smart-home-automations-'));
  const file = join(directory, 'automations.sqlite');
  using database = jest.spyOn(config, 'readSqlitePath').mockReturnValue(file);
  const start = () => NestFactory.createApplicationContext(AppModule, { logger: false, abortOnError: false });
  jest.useFakeTimers({ now: Date.parse('2026-11-28T11:59:59Z'), doNotFake: ['nextTick', 'setImmediate'] });
  try {
    const first = await start();
    try {
      announceLamp(first.get(MqttClient), 'online');
      const service = first.get(AutomationsService);
      await service.create({
        name: 'Дневной свет', enabled: true, trigger: { kind: 'daily', time: '15:00' },
        action: { deviceId: lampId, value: 'ON' },
      });
      await jest.advanceTimersByTimeAsync(2_000);
      expect(await service.read()).toMatchObject({ runs: [{ ruleName: 'Дневной свет', outcome: 'accepted' }] });
      expect(publish).toHaveBeenCalledTimes(1);
    } finally {
      await first.close();
    }

    const second = await start();
    try {
      announceLamp(second.get(MqttClient), 'offline');
      const service = second.get(AutomationsService);
      await jest.advanceTimersByTimeAsync(2_000);
      expect(await service.read()).toMatchObject({
        rules: [{ name: 'Дневной свет', enabled: true }], runs: [{ outcome: 'accepted' }],
      });
      jest.setSystemTime(Date.parse('2026-11-29T12:00:00Z'));
      await jest.advanceTimersByTimeAsync(1_000);
      expect(await service.read()).toMatchObject({ runs: [{ outcome: 'unavailable' }, { outcome: 'accepted' }] });
      expect(publish).toHaveBeenCalledTimes(1);

      const repository = second.get(AutomationsRepository);
      const run = (await service.read()).runs[0];
      if (!run) throw new Error('Expected a journal entry');
      for (let index = 0; index < 102; index++) {
        await repository.record({
          ruleId: run.ruleId, ruleName: run.ruleName, occurredAt: run.occurredAt, outcome: 'already-reported',
        });
      }
      expect(await second.get(DataSource).getRepository(automationRunEntity).count()).toBe(100);
      expect((await service.read()).runs.every((entry) => entry.outcome === 'already-reported')).toBe(true);
    } finally {
      await second.close();
    }
    expect(connect).toHaveBeenCalledTimes(2);
    expect(end).toHaveBeenCalledTimes(2);
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(zone).toHaveBeenCalledTimes(2);
    expect(database).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
    await Promise.all([file, file + '-wal', file + '-shm', file + '-journal'].map((path) => rm(path, { force: true })));
    await rmdir(directory);
  }
});

function announceLamp(client: MqttClient, availability: 'online' | 'offline'): void {
  const send = (topic: string, value: unknown) => {
    const payload = Buffer.from(JSON.stringify(value));
    client.emit('message', topic, payload, { cmd: 'publish', topic, payload, qos: 0, dup: false, retain: true });
  };
  client.connected = true;
  client.emit('connect', { cmd: 'connack', sessionPresent: false, returnCode: 0 });
  send('zigbee2mqtt/bridge/devices', [{
    ieee_address: lampId, friendly_name: 'lamp', type: 'Router', supported: true,
    definition: { exposes: [{ type: 'light', features: [{
      type: 'binary', property: 'state', access: 3, value_on: 'ON', value_off: 'OFF',
    }] }] },
  }]);
  send('zigbee2mqtt/bridge/state', { state: 'online' });
  send('zigbee2mqtt/lamp', { state: 'OFF' });
  send('zigbee2mqtt/lamp/availability', { state: availability });
}
