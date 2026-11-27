import 'reflect-metadata';
import { Duplex, PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import { connect, MqttClient } from 'mqtt';
import { MqttService } from '../src/mqtt/mqtt.service';

let client: MqttClient;
let mqtt: MqttService;

beforeEach(() => {
  client = connect('mqtt://127.0.0.1', { manualConnect: true });
  client.stream = new PassThrough();
  mqtt = new MqttService(client);
});

afterEach(() => {
  client.stream.destroy();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('publishes with QoS 0 and retain disabled', async () => {
  const publish = jest.spyOn(client, 'publishAsync').mockResolvedValue(undefined);
  client.connected = true;

  await mqtt.publish('test/lamp/set', 'ON');

  expect(publish).toHaveBeenCalledWith('test/lamp/set', 'ON', { qos: 0, retain: false });
});

it.each(['', 'test/+', 'test/\0', '\uD800', 'é'.repeat(32_768)])('rejects invalid publish topic %#', async (topic) => {
  const publish = jest.spyOn(client, 'publishAsync');
  client.connected = true;

  await expect(mqtt.publish(topic, 'ON')).rejects.toThrow('Invalid MQTT topic');
  expect(publish).not.toHaveBeenCalled();
});

it('rejects publishing and subscribing while disconnected', async () => {
  const publish = jest.spyOn(client, 'publishAsync');
  const subscribe = jest.spyOn(client, 'subscribeAsync');

  await expect(mqtt.publish('test/lamp/set', 'ON')).rejects.toThrow('not connected');
  await expect(mqtt.subscribe('test/#')).rejects.toThrow('not connected');
  expect(publish).not.toHaveBeenCalled();
  expect(subscribe).not.toHaveBeenCalled();
});

it('passes subscriptions to MQTT.js and propagates broker rejection', async () => {
  const subscribe = jest.spyOn(client, 'subscribeAsync')
    .mockResolvedValueOnce([{ topic: 'test/#', qos: 0 }])
    .mockRejectedValueOnce(new Error('Subscribe error: Not authorized'));
  client.connected = true;

  await mqtt.subscribe('test/#');
  expect(subscribe).toHaveBeenCalledWith('test/#', { qos: 0 });
  await expect(mqtt.subscribe('private/#')).rejects.toThrow('Not authorized');
});

it('dispatches raw messages until the handler is removed', () => {
  const handler = jest.fn<(topic: string, payload: Buffer, retained: boolean) => void>();
  const remove = mqtt.onMessage(handler);
  const payload = Buffer.from('{invalid JSON');

  emitMessage('test/lamp', payload, true);
  remove();
  emitMessage('test/lamp', payload);

  expect(handler).toHaveBeenCalledWith('test/lamp', payload, true);
  expect(handler).toHaveBeenCalledTimes(1);
});

it('handles a rejected message handler without logging its error details', async () => {
  const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  mqtt.onMessage(async () => { throw new Error('private payload'); });
  const payload = Buffer.from('payload');

  emitMessage('test/lamp', payload);
  await Promise.resolve();

  expect(logged.mock.calls).toEqual([['MQTT message handler failed']]);
});

it('closes the current socket when SUBACK does not arrive by the deadline', async () => {
  jest.useFakeTimers();
  jest.spyOn(client, 'subscribeAsync').mockImplementation(() => new Promise(() => {}));
  client.connected = true;

  const result = expect(mqtt.subscribe('test/#')).rejects.toThrow('MQTT operation timed out');
  await jest.advanceTimersByTimeAsync(5_000);
  await result;
  expect(client.stream.destroyed).toBe(true);
});

it('requests a graceful disconnect when online and rejects further publishes', async () => {
  const end = jest.spyOn(client, 'endAsync').mockResolvedValue(undefined);
  client.connected = true;

  await mqtt.onModuleDestroy();

  expect(end).toHaveBeenCalledWith(false);
  expect(mqtt.connected).toBe(false);
  await expect(mqtt.publish('test/lamp/set', 'ON')).rejects.toThrow('not connected');
});

it('bounds shutdown time when the socket does not close gracefully', async () => {
  jest.useFakeTimers();
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(client, 'endAsync').mockImplementation(() => new Promise(() => {}));
  client.connected = true;

  const shutdown = mqtt.onModuleDestroy();
  await jest.advanceTimersByTimeAsync(2_000);
  await shutdown;
  expect(client.stream.destroyed).toBe(true);
});

it('does not reconnect when a pending socket closes after shutdown', async () => {
  jest.useFakeTimers();
  client.stream.destroy();
  const stream = new Duplex({
    read() {},
    write(_chunk, _encoding, done) { done(); },
    destroy(_error, done) { setTimeout(done, 100); },
  });
  const openStream = jest.fn(() => stream);
  client = new MqttClient(openStream, { manualConnect: true, reconnectPeriod: 2_000 });
  mqtt = new MqttService(client);
  mqtt.onModuleInit();

  const shutdown = mqtt.onModuleDestroy();
  await jest.advanceTimersByTimeAsync(2_500);
  await shutdown;

  expect(stream.destroyed).toBe(true);
  expect(openStream).toHaveBeenCalledTimes(1);
});

function emitMessage(topic: string, payload: Buffer, retain = false): void {
  client.emit('message', topic, payload, { cmd: 'publish', topic, payload, qos: 0, dup: false, retain });
}
