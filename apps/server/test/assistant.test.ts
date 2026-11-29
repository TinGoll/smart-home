import 'reflect-metadata';
import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { DeviceView } from '@smart-home/shared';
import { MqttClient } from 'mqtt';
import { AppModule } from '../src/app.module';
import * as config from '../src/config';
import { DevicesService } from '../src/devices/devices.service';
import { HomeSettingsService } from '../src/home-settings/home-settings.service';

const lamp: DeviceView = {
  id: '0x0200000000000001', friendlyName: 'sim_lamp', kind: 'light', model: null,
  availability: 'online', reportedState: { state: 'OFF' },
  pendingCommand: { property: 'state', value: 'ON', expiresAt: '2026-11-28T10:00:00Z' },
  capabilities: [{ property: 'state', type: 'binary', reported: true, writable: true, values: ['ON', 'OFF'] }],
};
const secondLamp: DeviceView = {
  ...lamp, id: '0x0200000000000002', friendlyName: 'other_lamp', reportedState: { state: 'ON' }, pendingCommand: null,
};
const sensor: DeviceView = {
  id: '0x0200000000000003', friendlyName: 'sim_temperature', kind: 'sensor', model: null,
  availability: 'online', reportedState: { temperature: 22.5 }, pendingCommand: null,
  capabilities: [{ property: 'temperature', type: 'numeric', reported: true, writable: false, unit: '°C' }],
};
const deskLamp: DeviceView = { ...lamp, id: '0x0200000000000004', friendlyName: 'desk_lamp' };

let app: INestApplication;
let origin: string;

beforeAll(async () => {
  jest.replaceProperty(process, 'env', {
    ...process.env, ASSISTANT_PROVIDER: undefined, ASSISTANT_OPERATOR_TOKEN: '', ASSISTANT_CONTROL_DEVICE_IDS: '',
  });
  jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  jest.spyOn(MqttClient.prototype, 'connect').mockReturnThis();
  jest.spyOn(MqttClient.prototype, 'endAsync').mockResolvedValue(undefined);
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  const settings = app.get(HomeSettingsService);
  const kitchen = await settings.createRoom('Кухня');
  const livingRoom = await settings.createRoom('Гостиная');
  await settings.saveDevicePreferences(lamp.id, { roomId: kitchen.id, displayName: 'Люстра' });
  await settings.saveDevicePreferences(secondLamp.id, { roomId: livingRoom.id, displayName: 'Люстра' });
  await settings.saveDevicePreferences(sensor.id, { roomId: kitchen.id, displayName: 'Термометр' });
  await settings.saveDevicePreferences(deskLamp.id, { roomId: kitchen.id, displayName: 'Лампа на столе' });
});

afterAll(async () => {
  try {
    await app?.close();
  } finally {
    jest.restoreAllMocks();
  }
});

it('reads the device snapshot by saved room, saved name or MQTT name', async () => {
  using snapshot = jest.spyOn(app.get(DevicesService), 'snapshot')
    .mockReturnValue({ revision: 1, devices: [lamp, secondLamp, sensor, deskLamp] });
  await expect(ask('  Какая температура на кухне?  ')).resolves.toBe('«Термометр» (Кухня) — 22,5 °C.');
  await expect(ask('Сколько градусов у sim_temperature?')).resolves.toBe('«Термометр» (Кухня) — 22,5 °C.');
  await expect(ask('Включена ли Люстра в гостиной?')).resolves.toBe('«Люстра» (Гостиная) — питание включено.');
  await expect(ask('sim_lamp включена?')).resolves.toBe('«Люстра» (Кухня) — питание выключено.');
  await expect(ask('Лампа на столе включена?')).resolves.toBe('«Лампа на столе» (Кухня) — питание выключено.');
  await expect(ask('Люстра включена?')).resolves.toContain('Подходит несколько устройств');
  await expect(ask('Температура в спальне?')).resolves.toContain('Не нашлось подходящего устройства');
  expect(snapshot).toHaveBeenCalledTimes(7);
});

it('distinguishes offline, unknown availability and missing reports', async () => {
  using snapshot = jest.spyOn(app.get(DevicesService), 'snapshot')
    .mockReturnValueOnce({ revision: 1, devices: [{ ...sensor, availability: 'offline' }] })
    .mockReturnValueOnce({ revision: 2, devices: [{ ...sensor, availability: 'unknown' }] })
    .mockReturnValueOnce({ revision: 3, devices: [{ ...sensor, reportedState: {} }] });
  await expect(ask('Какая температура?')).resolves.toContain('устройство не в сети');
  await expect(ask('Какая температура?')).resolves.toContain('доступность пока неизвестна');
  await expect(ask('Какая температура?')).resolves.toContain('показаний пока нет');
  expect(snapshot).toHaveBeenCalledTimes(3);
});

it('validates the HTTP input and disables assistant control by default', async () => {
  using publish = jest.spyOn(MqttClient.prototype, 'publishAsync').mockResolvedValue(undefined);
  const response = await post({ message: 'Включи лампу на кухне' });
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual({ reply: 'Управление через ассистента отключено.' });
  expect(publish).not.toHaveBeenCalled();

  for (const body of [{ message: ' ' }, { message: 'x'.repeat(501) }, { message: 1 }, { message: 'OK', tool: 'write' }, []]) {
    expect((await post(body)).status).toBe(400);
  }
  expect((await post({ message: 'Какая температура?' }, 'https://example.com')).status).toBe(403);
});

async function ask(message: string): Promise<string> {
  const response = await post({ message }, origin);
  expect(response.status).toBe(200);
  const data: unknown = await response.json();
  if (typeof data !== 'object' || data === null || !('reply' in data) || typeof data.reply !== 'string') {
    throw new Error('Invalid assistant reply');
  }
  return data.reply;
}

function post(body: unknown, requestOrigin?: string): Promise<Response> {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (requestOrigin) headers.set('Origin', requestOrigin);
  return fetch(`${origin}/api/assistant/messages`, { method: 'POST', headers, body: JSON.stringify(body) });
}
