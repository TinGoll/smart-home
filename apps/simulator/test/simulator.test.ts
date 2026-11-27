import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { connect, type MqttClient } from 'mqtt';
import { readSetCommand } from '../src/devices.ts';
import { startSimulator } from '../src/simulator.ts';

const root = 'zigbee2mqtt';
const lamp = `${root}/sim_lamp`;
const plug = `${root}/sim_plug`;
const sensor = `${root}/sim_temperature`;

test('validates bounded JSON set payloads against the advertised state values', () => {
  assert.equal(readSetCommand(Buffer.from('{"state":"ON"}')), 'ON');
  assert.equal(readSetCommand('{"state":"OFF"}'), 'OFF');
  for (const payload of [
    '{', 'null', '42', '[]', '"ON"', '{}', '{"state":true}', '{"state":"TOGGLE"}',
    '{"state":"ON","temperature":20}', '{"brightness":255}', '{"state":"ON"}' + ' '.repeat(256),
  ]) {
    assert.equal(readSetCommand(Buffer.from(payload)), undefined, payload);
  }
});

test('announces the catalog, states and device availability after SUBACK', async (t) => {
  const { client, publish, subscribe } = setup(t);
  connectToBroker(client);
  assert.equal(publish.mock.callCount(), 0);
  await setImmediate();

  assert.deepEqual(subscribe.mock.calls[0]?.arguments, [[`${lamp}/set`, `${plug}/set`], {
    qos: 0, rap: true, rh: 2,
  }]);
  const reports = new Map(publish.mock.calls.map(({ arguments: [topic, payload] }) => [topic, payload]));
  assert.equal(reports.size, 8);
  const list = reports.get(`${root}/bridge/devices`);
  assert.equal(typeof list, 'string');
  const catalog: unknown = JSON.parse(String(list));
  assert.ok(Array.isArray(catalog));
  assert.equal(catalog.length, 3);
  assert.partialDeepStrictEqual(catalog, [
    {
      ieee_address: '0x0200000000000001', friendly_name: 'sim_lamp',
      definition: { exposes: [{ type: 'light', features: [{ property: 'state', access: 3 }] }] },
    },
    {
      ieee_address: '0x0200000000000002', friendly_name: 'sim_plug',
      definition: { exposes: [{ type: 'switch', features: [{ property: 'state', access: 3 }] }] },
    },
    {
      ieee_address: '0x0200000000000003', friendly_name: 'sim_temperature',
      definition: { exposes: [{ type: 'numeric', property: 'temperature', access: 1, unit: '°C' }] },
    },
  ]);
  assert.equal(reports.get(lamp), '{"state":"OFF"}');
  assert.equal(reports.get(plug), '{"state":"OFF"}');
  assert.equal(reports.get(sensor), '{"temperature":22.5}');
  for (const topic of [lamp, plug, sensor]) {
    assert.equal(reports.get(`${topic}/availability`), '{"state":"online"}');
  }
  assert.deepEqual(publish.mock.calls.at(-1)?.arguments, [`${root}/bridge/state`, '{"state":"online"}', {
    qos: 0, retain: true,
  }]);
});

test('updates only supported commands and retains the current state on reconnect', async (t) => {
  const { client, publish, subscribe } = setup(t);
  connectToBroker(client);
  await setImmediate();
  publish.mock.resetCalls();

  await command(client, `${lamp}/set`, '{"state":"ON"}');
  await command(client, `${lamp}/set`, '{"state":"ON"}');
  await command(client, `${lamp}/set`, '{"state":"OFF"}', true);
  await command(client, `${plug}/set`, '{"state":"ON"}');
  await command(client, `${plug}/set`, '{"state":"OFF"}');
  await command(client, `${plug}/set`, '{');
  await command(client, `${sensor}/set`, '{"temperature":32}');
  assert.deepEqual(publish.mock.calls.map(({ arguments: [topic, payload] }) => [topic, payload]), [
    [lamp, '{"state":"ON"}'], [plug, '{"state":"ON"}'], [plug, '{"state":"OFF"}'],
  ]);

  publish.mock.resetCalls();
  client.emit('close');
  connectToBroker(client);
  await setImmediate();
  assert.equal(subscribe.mock.callCount(), 2);
  assert.ok(publish.mock.calls.some(({ arguments: [topic, payload] }) => topic === lamp && payload === '{"state":"ON"}'));
  await command(client, `${lamp}/set`, '{"state":"OFF"}');
  assert.deepEqual(publish.mock.calls.at(-1)?.arguments, [lamp, '{"state":"OFF"}', { qos: 0, retain: true }]);
});

test('announces offline with QoS 1 before ending the connected session', async (t) => {
  const { client, publish, end, stop } = setup(t);
  connectToBroker(client);
  await setImmediate();
  publish.mock.resetCalls();

  await stop();

  assert.deepEqual(publish.mock.calls.map((call) => call.arguments), [
    `${lamp}/availability`, `${plug}/availability`, `${sensor}/availability`, `${root}/bridge/state`,
  ].map((topic) => [topic, '{"state":"offline"}', { qos: 1, retain: true }]));
  assert.deepEqual(end.mock.calls[0]?.arguments, [false]);
  await command(client, `${lamp}/set`, '{"state":"ON"}');
  assert.equal(publish.mock.callCount(), 4);
});

function setup(t: TestContext) {
  const client = connect('mqtt://127.0.0.1', { manualConnect: true, reconnectPeriod: 0 });
  client.stream = new PassThrough();
  t.mock.method(client, 'connect', () => client);
  const publish = t.mock.method(client, 'publishAsync', async () => undefined);
  const subscribe = t.mock.method(client, 'subscribeAsync', async () => []);
  const end = t.mock.method(client, 'endAsync', async () => undefined);
  const stop = startSimulator(client, () => {});
  t.after(async () => {
    await stop();
    client.stream.destroy();
  });
  return { client, publish, subscribe, end, stop };
}

function connectToBroker(client: MqttClient): void {
  client.connected = true;
  client.emit('connect', { cmd: 'connack', sessionPresent: false, returnCode: 0 });
}

function command(client: MqttClient, topic: string, json: string, retain = false): Promise<void> {
  return new Promise((resolve, reject) => {
    client.handleMessage({ cmd: 'publish', topic, payload: Buffer.from(json), qos: 0, dup: false, retain }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}
