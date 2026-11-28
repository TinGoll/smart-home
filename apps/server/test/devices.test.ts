import 'reflect-metadata';
import { once } from 'node:events';
import { beforeEach, afterEach, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MqttClient } from 'mqtt';
import { WebSocket } from 'ws';
import { AppModule } from '../src/app.module';
import * as config from '../src/config';
import { DevicesService } from '../src/devices/devices.service';

const lampId = '0x02000000000000af';
const sensorId = '0x0200000000000003';
const outletId = '0x0200000000000002';
const lampPath = `/devices/${lampId}`;
const lampTopic = 'zigbee2mqtt/lamp';
const readOnly = { type: 'numeric', property: 'temperature', access: 1 };

let app: INestApplication;
let origin: string;
let client: MqttClient;
const published = jest.fn<MqttClient['publishAsync']>();
const subscribed = jest.fn<MqttClient['subscribeAsync']>();

beforeEach(async () => {
  jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  published.mockReset().mockResolvedValue(undefined);
  subscribed.mockReset().mockResolvedValue([]);
  jest.spyOn(MqttClient.prototype, 'connect').mockReturnThis();
  jest.spyOn(MqttClient.prototype, 'endAsync').mockResolvedValue(undefined);
  jest.spyOn(MqttClient.prototype, 'subscribeAsync').mockImplementation(subscribed);
  jest.spyOn(MqttClient.prototype, 'publishAsync').mockImplementation(published);
  app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  client = app.get(MqttClient);
  client.options.reconnectPeriod = 0;
});

afterEach(async () => {
  await app.close();
  jest.restoreAllMocks();
});

it('discovers devices and applies reports received before the catalog', async () => {
  expect(await get('/devices')).toEqual([]);
  connectBroker();
  send(lampTopic, { state: 'OFF' }, true);
  send('zigbee2mqtt/sensor', { temperature: 22.5 }, true);
  send(`${lampTopic}/availability`, { state: 'online' }, true);
  send('zigbee2mqtt/bridge/state', { state: 'online' }, true);
  sendCatalog();

  expect(subscribed).toHaveBeenCalledWith('zigbee2mqtt/#', { qos: 0 });
  expect(await get('/devices')).toEqual([
    expect.objectContaining({ id: lampId, friendlyName: 'lamp', kind: 'light', availability: 'online' }),
    expect.objectContaining({ id: outletId, friendlyName: 'outlet', kind: 'switch', availability: 'unknown' }),
    expect.objectContaining({ id: sensorId, kind: 'sensor', reportedState: { temperature: 22.5 } }),
  ]);
  expect(await get(`/devices/${lampId.toUpperCase()}`)).toMatchObject({
    id: lampId,
    capabilities: [{ property: 'state', type: 'binary', reported: true, writable: true, values: ['ON', 'OFF'] }],
    reportedState: { state: 'OFF' }, pendingCommand: null,
  });
  expect((await fetch(`${origin}/devices/invalid`)).status).toBe(400);
  expect((await fetch(`${origin}/devices/0x0200000000000009`)).status).toBe(404);
});

it('accepts a non-retained command and waits for a matching live report', async () => {
  announceLamp();
  const response = await act(lampId, 'ON');
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ deviceId: lampId, property: 'state', value: 'ON', status: 'accepted' });
  expect(published).toHaveBeenCalledWith(`${lampTopic}/set`, '{"state":"ON"}', { qos: 0, retain: false });
  expect(await get(lampPath)).toMatchObject({
    reportedState: { state: 'OFF' }, pendingCommand: { property: 'state', value: 'ON' },
  });
  expect((await act(lampId, 'OFF')).status).toBe(409);
  expect((await act(lampId, 'ON')).status).toBe(202);
  expect(published).toHaveBeenCalledTimes(1);

  send(lampTopic, { state: 'ON' }, true);
  send(`${lampTopic}/set`, { state: 'ON' });
  send(lampTopic, { state: 'OFF' });
  expect(await get(lampPath)).toMatchObject({ reportedState: { state: 'OFF' }, pendingCommand: { value: 'ON' } });

  send(lampTopic, { state: 'ON' });
  expect(await get(lampPath)).toMatchObject({ reportedState: { state: 'ON' }, pendingCommand: null });
  const noOp = await act(lampId, 'ON');
  expect(await noOp.json()).toMatchObject({ status: 'already-reported' });
  expect(published).toHaveBeenCalledTimes(1);
});

it('rejects invalid requests, unavailable writes and capabilities without write access', async () => {
  connectBroker();
  sendCatalog();
  send('zigbee2mqtt/bridge/state', { state: 'online' });
  expect((await act(lampId, 'ON')).status).toBe(503);
  send(`${lampTopic}/availability`, { state: 'online' });
  for (const body of [null, [], { property: 'state', value: 'TOGGLE' }, { property: 'state', value: 'ON', retain: true }]) {
    expect((await post(lampId, body)).status).toBe(400);
  }
  expect((await act(sensorId, 'ON')).status).toBe(400);
  expect((await post(sensorId, { property: 'temperature', value: 20 })).status).toBe(400);

  sendCatalog(lamp('lamp', 5));
  expect(await get(lampPath)).toMatchObject({ capabilities: [{ property: 'state', reported: true, writable: false }] });
  expect((await act(lampId, 'ON')).status).toBe(400);
  sendCatalog(lamp('lamp', 2));
  expect((await act(lampId, 'ON')).status).toBe(400);
  sendCatalog();
  send('zigbee2mqtt/bridge/state', { state: 'offline' });
  expect((await act(lampId, 'ON')).status).toBe(503);
  expect(await get(lampPath)).toMatchObject({ availability: 'offline' });
  expect(published).not.toHaveBeenCalled();
});

it('keeps IEEE identity across rename and ignores invalid catalog snapshots', async () => {
  announceLamp();
  sendCatalog(lamp('kitchen/lamp'));
  send(lampTopic, { state: 'ON' });
  send('zigbee2mqtt/bridge/devices', [{ type: 'Router', supported: true, ieee_address: 'bad' }]);
  sendRaw('zigbee2mqtt/bridge/devices', '{');
  sendCatalog(lamp('kitchen/lamp'), lamp('ambiguous'));

  expect(await get(lampPath)).toMatchObject({
    id: lampId, friendlyName: 'kitchen/lamp', reportedState: { state: 'OFF' }, availability: 'unknown',
  });
  send('zigbee2mqtt/kitchen/lamp/availability', { state: 'online' });
  expect((await act(lampId, 'ON')).status).toBe(202);
  expect(published).toHaveBeenCalledWith('zigbee2mqtt/kitchen/lamp/set', '{"state":"ON"}', { qos: 0, retain: false });
  send('zigbee2mqtt/bridge/devices', []);
  expect((await fetch(`${origin}${lampPath}`)).status).toBe(404);
});

it('clears pending and observations on disconnect and rebuilds them after reconnect', async () => {
  announceLamp();
  expect((await act(lampId, 'ON')).status).toBe(202);
  client.emit('close');
  expect(await get(lampPath)).toMatchObject({ availability: 'offline', reportedState: {}, pendingCommand: null });
  expect((await act(lampId, 'ON')).status).toBe(503);
  connectBroker();
  send(`${lampTopic}/availability`, { state: 'online' }, true);
  send(lampTopic, { state: 'ON' }, true);
  send('zigbee2mqtt/bridge/state', { state: 'online' }, true);
  expect(await get(lampPath)).toMatchObject({ availability: 'unknown', reportedState: {} });
  sendCatalog();
  expect(await get(lampPath)).toMatchObject({ availability: 'online', reportedState: { state: 'ON' }, pendingCommand: null });
  expect(subscribed).toHaveBeenCalledTimes(2);
});

it('releases an expired pending command without changing reported state', async () => {
  announceLamp();
  using now = jest.spyOn(Date, 'now').mockReturnValue(1_000);
  expect((await act(lampId, 'ON')).status).toBe(202);
  now.mockReturnValue(11_000);
  expect(await get(lampPath)).toMatchObject({ reportedState: { state: 'OFF' }, pendingCommand: null });
  expect((await act(lampId, 'ON')).status).toBe(202);
  expect(published).toHaveBeenCalledTimes(2);
});

it('rolls back pending on publication failure, even after a catalog refresh', async () => {
  announceLamp();
  published.mockImplementationOnce(async () => {
    sendCatalog();
    throw new Error('Socket closed');
  });
  expect((await act(lampId, 'ON')).status).toBe(503);
  expect(await get(lampPath)).toMatchObject({ reportedState: { state: 'OFF' }, pendingCommand: null });
  expect((await act(lampId, 'ON')).status).toBe(202);
});

it('publishes ordered deltas from the REST revision and skips duplicate reports', async () => {
  announceLamp();
  const socket = await openSocket();
  try {
    const snapshot = await fetch(`${origin}/devices`);
    expect(snapshot.headers.get('cache-control')).toBe('no-store');
    const revision = Number(snapshot.headers.get('x-devices-revision'));
    expect(revision).toBeGreaterThan(0);
    expect(await snapshot.json()).toHaveLength(3);

    const state = nextUpdate(socket);
    send(lampTopic, { state: 'OFF' });
    send(lampTopic, { state: 'ON' });
    expect(await state).toEqual({
      type: 'devices.changed', revision: revision + 1, removedIds: [],
      upserts: [expect.objectContaining({ id: lampId, reportedState: { state: 'ON' } })],
    });

    const removed = nextUpdate(socket);
    send('zigbee2mqtt/bridge/devices', []);
    expect(await removed).toEqual({
      type: 'devices.changed', revision: revision + 2, upserts: [], removedIds: [lampId, outletId, sensorId],
    });
  } finally {
    socket.terminate();
  }
});

it('pushes command expiry by timer without a REST read', async () => {
  announceLamp();
  const socket = await openSocket();
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    const accepted = nextUpdate(socket);
    const service = app.get(DevicesService);
    await service.command(lampId, { property: 'state', value: 'ON' });
    expect(await accepted).toMatchObject({ upserts: [expect.objectContaining({ pendingCommand: { property: 'state', value: 'ON', expiresAt: expect.any(String) } })] });

    const expired = nextUpdate(socket);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(await expired).toMatchObject({ upserts: [expect.objectContaining({ reportedState: { state: 'OFF' }, pendingCommand: null })] });
  } finally {
    jest.useRealTimers();
    socket.terminate();
  }
});

it('rejects an external browser origin and closes a client that sends application data', async () => {
  const remote = new WebSocket(socketUrl(), { origin: 'https://example.com' });
  const [error] = await once(remote, 'error', { signal: AbortSignal.timeout(2_000) });
  expect(String(error)).toContain('403');

  const local = await openSocket();
  const closed = once(local, 'close', { signal: AbortSignal.timeout(2_000) });
  local.send('{}');
  expect((await closed)[0]).toBe(1008);
});

it('runs a configured temperature crossing once, ignores retained values and honours disabling', async () => {
  const path = '/api/automations';
  const sensorTopic = 'zigbee2mqtt/sensor';
  announceLamp();
  send(sensorTopic, { temperature: 20 }, true);
  send(`${sensorTopic}/availability`, { state: 'online' }, true);
  const draft = {
    name: 'Когда станет теплее', enabled: true,
    trigger: { kind: 'temperature', deviceId: sensorId, comparison: 'above', threshold: 25 },
    action: { deviceId: lampId, value: 'ON' },
  };
  const write = (method: 'POST' | 'PUT' | 'DELETE', suffix: string, body?: unknown) => fetch(origin + path + suffix, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  expect((await write('POST', '', { ...draft, action: { deviceId: sensorId, value: 'ON' } })).status).toBe(400);
  expect((await write('POST', '', { ...draft, trigger: { kind: 'daily', time: '24:00' } })).status).toBe(400);

  const response = await write('POST', '', draft);
  expect(response.status).toBe(201);
  const rule: unknown = await response.json();
  if (typeof rule !== 'object' || rule === null || !('id' in rule) || typeof rule.id !== 'string') {
    throw new Error('Expected automation ID');
  }
  send(sensorTopic, { temperature: 28 }, true);
  send(sensorTopic, { temperature: 25 });
  expect(await get(path)).toMatchObject({ runs: [] });
  expect(published).not.toHaveBeenCalled();
  send(sensorTopic, { temperature: 26 });
  send(sensorTopic, { temperature: 26 });
  send(sensorTopic, { temperature: 29 });
  expect(await get(path)).toMatchObject({
    runs: [{ ruleId: rule.id, ruleName: draft.name, outcome: 'accepted' }],
  });
  expect(published).toHaveBeenCalledTimes(1);
  expect(published).toHaveBeenCalledWith(`${lampTopic}/set`, '{"state":"ON"}', { qos: 0, retain: false });
  expect(await get(lampPath)).toMatchObject({ reportedState: { state: 'OFF' }, pendingCommand: { value: 'ON' } });
  send(lampTopic, { state: 'ON' });
  expect(await get(lampPath)).toMatchObject({ reportedState: { state: 'ON' }, pendingCommand: null });

  send(sensorTopic, { temperature: 22 });
  send(`${sensorTopic}/availability`, { state: 'offline' });
  send(`${sensorTopic}/availability`, { state: 'online' });
  send(sensorTopic, { temperature: 28 });
  expect(await get(path)).toMatchObject({ runs: [{ outcome: 'accepted' }] });

  expect((await write('PUT', `/${rule.id}/enabled`, { enabled: false })).status).toBe(204);
  send(sensorTopic, { temperature: 22 });
  send(sensorTopic, { temperature: 26 });
  expect(await get(path)).toMatchObject({ rules: [{ id: rule.id, enabled: false }], runs: [{ outcome: 'accepted' }] });
  expect(published).toHaveBeenCalledTimes(1);
  expect((await write('DELETE', `/${rule.id}`)).status).toBe(204);
  expect(await get(path)).toMatchObject({ rules: [], runs: [{ ruleName: draft.name }] });
});

it('runs available scene actions once and reports failures per device', async () => {
  const path = '/api/scenes';
  const actions = [{ deviceId: lampId, value: 'ON' }, { deviceId: outletId, value: 'ON' }];
  announceLamp();
  send('zigbee2mqtt/outlet/availability', { state: 'offline' });
  const write = (method: 'POST' | 'PUT' | 'DELETE', suffix: string, body?: unknown, requestOrigin?: string) =>
    fetch(origin + path + suffix, {
      method,
      headers: { 'Content-Type': 'application/json', ...(requestOrigin ? { Origin: requestOrigin } : {}) },
      body: JSON.stringify(body),
    });

  for (const invalid of [
    [],
    [{ deviceId: sensorId, value: 'ON' }],
    [{ deviceId: lampId, value: 'TOGGLE' }],
    [...actions, { deviceId: lampId.toUpperCase(), value: 'OFF' }],
    Array.from({ length: 17 }, () => actions[0]),
  ]) {
    expect((await write('POST', '', { name: 'Проверка', actions: invalid })).status).toBe(400);
  }
  const response = await write('POST', '', { name: '  Вечер  ', actions });
  expect(response.status).toBe(201);
  const scene: unknown = await response.json();
  if (typeof scene !== 'object' || scene === null || !('id' in scene) || typeof scene.id !== 'string') {
    throw new Error('Expected scene ID');
  }
  const item = '/' + scene.id;
  expect(await get(path)).toEqual([{ id: scene.id, name: 'Вечер', actions }]);
  expect((await write('POST', item + '/run', undefined, 'https://example.com')).status).toBe(403);
  expect(published).not.toHaveBeenCalled();

  let finishPublish = () => {};
  let startPublish = () => {};
  const started = new Promise<void>((resolve) => { startPublish = resolve; });
  published.mockImplementationOnce(() => new Promise((resolve) => {
    finishPublish = () => resolve(undefined);
    startPublish();
  }));
  const inFlight = write('POST', item + '/run');
  try {
    await started;
    expect((await write('POST', item + '/run')).status).toBe(409);
  } finally {
    finishPublish();
  }
  const run = await inFlight;
  expect(run.status).toBe(200);
  expect(await run.json()).toEqual({
    sceneId: scene.id,
    sceneName: 'Вечер',
    results: [{ ...actions[0], outcome: 'accepted' }, { ...actions[1], outcome: 'unavailable' }],
  });
  expect(published).toHaveBeenCalledTimes(1);
  expect(published).toHaveBeenCalledWith(`${lampTopic}/set`, '{"state":"ON"}', { qos: 0, retain: false });
  expect(await get(lampPath)).toMatchObject({ reportedState: { state: 'OFF' }, pendingCommand: { value: 'ON' } });
  send(lampTopic, { state: 'ON' });

  send('zigbee2mqtt/bridge/devices', [lamp()]);
  expect((await write('PUT', item, { name: 'Тихий вечер', actions })).status).toBe(204);
  const rerun = await write('POST', item + '/run');
  expect(await rerun.json()).toMatchObject({
    sceneName: 'Тихий вечер', results: [{ outcome: 'already-reported' }, { outcome: 'invalid-device' }],
  });
  expect(published).toHaveBeenCalledTimes(1);
  expect((await write('DELETE', item)).status).toBe(204);
  expect((await write('POST', item + '/run')).status).toBe(404);
});

it('keeps live temperatures at a bounded rate and reports broker and bridge status independently', async () => {
  const monitoring = '/api/monitoring';
  const history = '/api/telemetry';
  const sensor = 'zigbee2mqtt/sensor';
  const start = Date.parse('2026-11-28T13:00:00Z');
  using clock = jest.spyOn(Date, 'now').mockReturnValue(start);
  expect(await get(monitoring)).toMatchObject({
    api: 'online', sqlite: 'online', mqtt: 'offline', zigbee: 'offline', knownDevices: 0, onlineDevices: 0,
  });
  connectBroker();
  expect(await get(monitoring)).toMatchObject({ mqtt: 'online', zigbee: 'unknown' });
  sendCatalog();
  send('zigbee2mqtt/bridge/state', { state: 'online' }, true);
  send(`${sensor}/availability`, { state: 'online' }, true);
  send(sensor, { temperature: 22.5 }, true);
  expect(await get(history)).toMatchObject({
    sensors: [{ id: sensorId, friendlyName: 'sensor' }], deviceId: sensorId, points: [],
  });
  expect(await get(monitoring)).toMatchObject({ mqtt: 'online', zigbee: 'online', knownDevices: 3, onlineDevices: 1 });

  send(sensor, { temperature: 22.5 });
  expect(await get(history)).toMatchObject({ points: [{ recordedAt: start, celsius: 22.5 }] });
  clock.mockReturnValue(start + 1_000);
  send(sensor, { temperature: 90 });
  clock.mockReturnValue(start + 15_000);
  send(sensor, { temperature: -4.25 });
  expect(await get(history + '?range=hour&deviceId=' + sensorId.toUpperCase())).toMatchObject({
    intervalMs: 15_000, points: [{ recordedAt: start, celsius: 22.5 }, { recordedAt: start + 15_000, celsius: -4.25 }],
  });
  expect(await get(history + '?range=day')).toMatchObject({
    intervalMs: 300_000, points: [{ recordedAt: start + 15_000, celsius: -4.25 }],
  });

  send('zigbee2mqtt/bridge/state', { state: 'offline' });
  expect(await get(monitoring)).toMatchObject({ mqtt: 'online', zigbee: 'offline', onlineDevices: 0 });
  send(sensor, { temperature: 500 });
  client.connected = false;
  client.emit('close');
  expect(await get(monitoring)).toMatchObject({ mqtt: 'offline', zigbee: 'offline', sqlite: 'online' });
  expect(await get(history + '?range=hour')).toMatchObject({
    sensors: [{ id: sensorId, friendlyName: 'sensor' }], points: [
      { recordedAt: start, celsius: 22.5 }, { recordedAt: start + 15_000, celsius: -4.25 },
    ],
  });
  expect((await fetch(origin + history + '?range=all')).status).toBe(400);
  expect((await fetch(origin + history + '?deviceId=bad')).status).toBe(400);
});

function socketUrl(): string {
  return origin.replace(/^http:/, 'ws:') + '/devices/events';
}

async function openSocket(): Promise<WebSocket> {
  const socket = new WebSocket(socketUrl(), { origin: 'http://127.0.0.1:5173' });
  await once(socket, 'open', { signal: AbortSignal.timeout(2_000) });
  return socket;
}

async function nextUpdate(socket: WebSocket): Promise<unknown> {
  const [payload] = await once(socket, 'message', { signal: AbortSignal.timeout(2_000) });
  return JSON.parse(String(payload));
}

function connectBroker(): void {
  client.connected = true;
  client.emit('connect', { cmd: 'connack', sessionPresent: false, returnCode: 0 });
}

function announceLamp(): void {
  connectBroker();
  sendCatalog();
  send(lampTopic, { state: 'OFF' }, true);
  send(`${lampTopic}/availability`, { state: 'online' }, true);
  send('zigbee2mqtt/bridge/state', { state: 'online' }, true);
}

function lamp(friendlyName = 'lamp', access = 3) {
  return {
    ieee_address: lampId, friendly_name: friendlyName, type: 'Router', supported: true,
    definition: {
      model: 'Test Lamp',
      exposes: [{ type: 'light', features: [{ type: 'binary', property: 'state', value_on: 'ON', value_off: 'OFF', access }] }],
    },
  };
}

function sendCatalog(light = lamp(), duplicate?: ReturnType<typeof lamp>): void {
  const outlet = lamp('outlet');
  send('zigbee2mqtt/bridge/devices', [
    { type: 'Coordinator', supported: false },
    light,
    {
      ...outlet, ieee_address: outletId,
      definition: { ...outlet.definition, exposes: outlet.definition.exposes.map((expose) => ({ ...expose, type: 'switch' })) },
    },
    {
      ieee_address: sensorId, friendly_name: 'sensor', type: 'EndDevice', supported: true,
      definition: { model: 'Test Sensor', exposes: [readOnly] },
    },
    ...(duplicate ? [duplicate] : []),
  ], true);
}

function send(topic: string, value: unknown, retained = false): void {
  sendRaw(topic, JSON.stringify(value), retained);
}

function sendRaw(topic: string, wire: string, retain = false): void {
  const payload = Buffer.from(wire);
  client.emit('message', topic, payload, { cmd: 'publish', topic, payload, qos: 0, dup: false, retain });
}

async function get(path: string): Promise<unknown> {
  const response = await fetch(`${origin}${path}`);
  expect(response.status).toBe(200);
  return response.json();
}

function post(id: string, command: unknown): Promise<Response> {
  return fetch(`${origin}/devices/${id}/commands`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command),
  });
}

function act(id: string, value: string): Promise<Response> {
  return post(id, { property: 'state', value });
}
