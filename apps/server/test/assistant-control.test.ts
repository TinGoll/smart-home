import 'reflect-metadata';
import { once } from 'node:events';
import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AssistantPowerProposal, DeviceView } from '@smart-home/shared';
import { MqttClient } from 'mqtt';
import { WebSocket } from 'ws';
import { AppModule } from '../src/app.module';
import * as config from '../src/config';
import { DevicesService } from '../src/devices/devices.service';
import { HomeSettingsService } from '../src/home-settings/home-settings.service';

const operatorKey = 'ab'.repeat(32);
const phoneOrigin = 'https://smart-home.example:8443';
const lamp: DeviceView = {
  id: '0x0200000000000001', friendlyName: 'sim_lamp', kind: 'light', model: null,
  availability: 'online', reportedState: { state: 'ON' }, pendingCommand: null,
  capabilities: [{ property: 'state', type: 'binary', reported: true, writable: true, values: ['ON', 'OFF'] }],
};
const unlisted: DeviceView = { ...lamp, id: '0x0200000000000002', friendlyName: 'unlisted', kind: 'switch' };
const readOnly: DeviceView = {
  ...lamp, id: '0x0200000000000003', friendlyName: 'read_only',
  capabilities: [{ property: 'state', type: 'binary', reported: true, writable: false, values: ['ON', 'OFF'] }],
};

const dispatch = jest.fn<DevicesService['dispatchPowerActionWithReport']>();
let app: INestApplication;
let origin: string;
let catalog: DeviceView[];

beforeAll(async () => {
  jest.replaceProperty(process, 'env', {
    ...process.env, ASSISTANT_PROVIDER: 'mock', ASSISTANT_OPERATOR_TOKEN: operatorKey,
    ASSISTANT_CONTROL_DEVICE_IDS: [lamp.id, readOnly.id].join(','), ASSISTANT_OPERATOR_NAME: 'Алексей',
    QUICK_CONTROL_ORIGIN: phoneOrigin,
  });
  jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  jest.spyOn(MqttClient.prototype, 'connect').mockReturnThis();
  jest.spyOn(MqttClient.prototype, 'endAsync').mockResolvedValue(undefined);
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  const settings = app.get(HomeSettingsService);
  const kitchen = await settings.createRoom('Кухня');
  await settings.saveDevicePreferences(lamp.id, { roomId: kitchen.id, displayName: 'Люстра' });
  const devices = app.get(DevicesService);
  jest.spyOn(devices, 'snapshot').mockImplementation(() => ({ revision: 1, devices: catalog }));
  jest.spyOn(devices, 'dispatchPowerActionWithReport').mockImplementation(dispatch);
});

beforeEach(() => {
  catalog = [lamp, unlisted, readOnly];
  dispatch.mockReset().mockResolvedValue({ outcome: 'accepted', report: Promise.resolve(undefined) });
});

afterAll(async () => {
  try {
    await app?.close();
  } finally {
    jest.restoreAllMocks();
  }
});

it('requires operator access and consumes the exact bound command once, including during a race', async () => {
  expect((await post('session', { token: 'cd'.repeat(32) })).status).toBe(401);
  expect((await post('session', { token: 'short' })).status).toBe(400);
  expect((await post('session', { token: operatorKey }, { origin: 'https://example.com' })).status).toBe(403);
  const unauthenticated = await post('messages', { message: 'Выключи Люстру на кухне' });
  expect(await unauthenticated.json()).toEqual({
    reply: expect.any(String), requiresOperator: true,
  });

  const first = await login();
  const second = await login();
  const action = await propose(first, 'Выключи Люстру на кухне');
  expect(action).toMatchObject({ device: '«Люстра» (Кухня)', value: 'OFF' });
  expect((await decide(action.id, 'confirm')).status).toBe(401);
  expect((await decide(action.id, 'confirm', second)).status).toBe(410);
  expect((await post('confirmations/' + action.id, { decision: 'confirm', value: 'ON' }, { token: first })).status).toBe(400);
  expect(dispatch).not.toHaveBeenCalled();

  const responses = await Promise.all([decide(action.id, 'confirm', first), decide(action.id, 'confirm', first)]);
  expect(responses.map((response) => response.status).sort()).toEqual([200, 410]);
  const accepted = responses.find((response) => response.ok);
  expect(await accepted?.json()).toEqual({ outcome: 'accepted' });
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith({ deviceId: lamp.id, value: 'OFF' });
});

it('uses the web profile only during an active session and names the exact pending action', async () => {
  const message = 'Дважды два — четыре';
  expect(await (await post('messages', { message })).json()).toEqual({
    reply: 'Верно. Но ты мог бы выбрать задачку посложнее.',
  });
  expect((await post('messages', { message, profileName: 'Алексей' })).status).toBe(400);

  const start = Date.now();
  using clock = jest.spyOn(Date, 'now').mockReturnValue(start);
  const token = await login();
  expect(await (await post('messages', { message }, { token })).json()).toEqual({
    reply: 'Верно, Алексей. Но ты мог бы выбрать задачку посложнее.',
  });
  expect(await (await post('messages', { message: 'Ты опять всё напутал' }, { token })).json()).toEqual({
    reply: 'Так и запишу, Алексей. Роме пожалуюсь.',
  });
  expect(await (await post('messages', { message: 'Выключи Люстру на кухне' }, { token })).json()).toMatchObject({
    reply: 'Выключить «Люстра» (Кухня)? Подтверди, Алексей.',
    proposal: { device: '«Люстра» (Кухня)', value: 'OFF' },
  });
  expect(dispatch).not.toHaveBeenCalled();

  clock.mockReturnValue(start + 15 * 60_000);
  expect(await (await post('messages', { message }, { token })).json()).toMatchObject({
    reply: 'Верно. Но ты мог бы выбрать задачку посложнее.',
  });
});

it('supersedes old proposals and honours cancellation and logout', async () => {
  const token = await login();
  const old = await propose(token, 'Выключи sim_lamp');
  const next = await propose(token, 'Включи sim_lamp');
  expect((await decide(old.id, 'confirm', token)).status).toBe(410);
  const cancellation = await decide(next.id, 'cancel', token);
  expect(cancellation.status).toBe(200);
  expect(await cancellation.json()).toEqual({ outcome: 'cancelled' });
  expect((await decide(next.id, 'confirm', token)).status).toBe(410);

  const last = await propose(token, 'Включи sim_lamp');
  const logout = await fetch(`${origin}/api/assistant/session`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
  });
  expect(logout.status).toBe(204);
  expect((await decide(last.id, 'confirm', token)).status).toBe(401);
  expect(dispatch).not.toHaveBeenCalled();
});

it('expires confirmations after a minute and operator access after fifteen minutes', async () => {
  const start = Date.now();
  using clock = jest.spyOn(Date, 'now').mockReturnValue(start);
  const token = await login();
  const action = await propose(token, 'Выключи sim_lamp');
  expect(Date.parse(action.expiresAt)).toBe(start + 60_000);
  clock.mockReturnValue(start + 60_000);
  expect((await decide(action.id, 'confirm', token)).status).toBe(410);
  clock.mockReturnValue(start + 15 * 60_000 - 1000);
  const last = await propose(token, 'Выключи sim_lamp');
  expect(Date.parse(last.expiresAt)).toBe(start + 15 * 60_000);
  clock.mockReturnValue(start + 15 * 60_000);
  expect((await decide(last.id, 'confirm', token)).status).toBe(401);
  const response = await post('messages', { message: 'Выключи sim_lamp' }, { token });
  expect(await response.json()).toMatchObject({ requiresOperator: true });
  expect(dispatch).not.toHaveBeenCalled();
});

it('requires an unambiguous target and revalidates device capabilities after confirmation', async () => {
  const token = await login();
  for (const message of ['Выключи unlisted', 'Выключи read_only', 'Выключи лампу', 'Выключи на кухне']) {
    const response = await post('messages', { message }, { token });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ reply: expect.any(String) });
  }
  catalog = [{ ...lamp, availability: 'offline' }];
  const offline = await post('messages', { message: 'Выключи sim_lamp' }, { token });
  expect(await offline.json()).toEqual({ reply: expect.stringContaining('устройство не в сети') });
  catalog = [lamp];
  const action = await propose(token, 'Выключи лампу на кухне');
  catalog = [{ ...readOnly, id: lamp.id }];
  const response = await decide(action.id, 'confirm', token);
  expect(await response.json()).toEqual({ outcome: 'invalid-device' });
  expect(dispatch).not.toHaveBeenCalled();
});

it('requires an active operator and an allowlisted device for direct power commands', async () => {
  const start = Date.now();
  using clock = jest.spyOn(Date, 'now').mockReturnValue(start);
  using command = jest.spyOn(app.get(DevicesService), 'command').mockResolvedValue({
    deviceId: lamp.id, property: 'state', value: 'OFF', status: 'accepted',
  });
  const send = (id: string, token?: string, requestOrigin?: string) => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (requestOrigin) headers.set('Origin', requestOrigin);
    return fetch(`${origin}/devices/${id}/commands`, {
      method: 'POST', headers, body: JSON.stringify({ property: 'state', value: 'OFF' }),
    });
  };

  expect((await send(lamp.id)).status).toBe(401);
  const first = await login(phoneOrigin);
  expect((await send(lamp.id, first, 'https://different.example')).status).toBe(403);
  expect((await send(unlisted.id, first, phoneOrigin)).status).toBe(403);
  expect(command).not.toHaveBeenCalled();
  expect((await send(lamp.id.toUpperCase(), first, phoneOrigin)).status).toBe(202);
  expect(command).toHaveBeenCalledTimes(1);
  expect(command).toHaveBeenCalledWith(lamp.id, { property: 'state', value: 'OFF' });

  const logout = await fetch(`${origin}/api/assistant/session`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${first}`, Origin: phoneOrigin },
  });
  expect(logout.status).toBe(204);
  expect((await send(lamp.id, first)).status).toBe(401);
  const next = await login(phoneOrigin);
  clock.mockReturnValue(start + 15 * 60_000);
  expect((await send(lamp.id, next, phoneOrigin)).status).toBe(401);
  expect(command).toHaveBeenCalledTimes(1);
});

it('serves separate standalone manifests with stable identity through a rename', async () => {
  const manifest = async (id: string): Promise<unknown> => {
    const response = await fetch(`${origin}/devices/${id}/manifest.webmanifest`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('application/manifest+json');
    return response.json();
  };
  const firstPath = `/quick-control/${lamp.id}`;
  const secondPath = `/quick-control/${unlisted.id}`;
  expect(await manifest(lamp.id)).toMatchObject({
    id: firstPath, start_url: firstPath, scope: firstPath, name: 'Люстра', display: 'standalone',
    icons: [{ sizes: '192x192' }, { sizes: '512x512' }],
  });
  expect(await manifest(unlisted.id)).toMatchObject({ id: secondPath, start_url: secondPath });
  catalog = [{ ...unlisted, friendlyName: 'Розетка' }];
  expect(await manifest(unlisted.id)).toMatchObject({ id: secondPath, start_url: secondPath, name: 'Розетка' });
  expect((await fetch(`${origin}/devices/invalid/manifest.webmanifest`)).status).toBe(400);
});

it('opens the device stream from the configured HTTPS origin', async () => {
  const socket = new WebSocket(origin.replace(/^http:/, 'ws:') + '/devices/events', { origin: phoneOrigin });
  try {
    await once(socket, 'open', { signal: AbortSignal.timeout(2_000) });
  } finally {
    socket.terminate();
  }
});

async function login(requestOrigin?: string): Promise<string> {
  const response = await post('session', { token: operatorKey }, { origin: requestOrigin });
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null || !('token' in body) || typeof body.token !== 'string') {
    throw new Error('Expected session token');
  }
  expect(body.token).not.toBe(operatorKey);
  return body.token;
}

async function propose(token: string, message: string): Promise<AssistantPowerProposal> {
  const response = await post('messages', { message }, { token });
  expect(response.status).toBe(200);
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null || !('proposal' in body)) throw new Error('Expected proposal');
  const action = body.proposal;
  if (typeof action !== 'object' || action === null || !('id' in action) || typeof action.id !== 'string'
      || !('device' in action) || typeof action.device !== 'string' || !('expiresAt' in action) || typeof action.expiresAt !== 'string'
      || !('value' in action) || (action.value !== 'ON' && action.value !== 'OFF')) {
    throw new Error('Invalid proposal');
  }
  return { id: action.id, device: action.device, value: action.value, expiresAt: action.expiresAt };
}

function decide(id: string, decision: 'cancel' | 'confirm', token?: string): Promise<Response> {
  return post('confirmations/' + id, { decision }, { token });
}

function post(path: string, body: unknown, options: { token?: string; origin?: string } = {}): Promise<Response> {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.origin) headers.set('Origin', options.origin);
  return fetch(`${origin}/api/assistant/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}
