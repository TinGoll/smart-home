import 'reflect-metadata';
import { setImmediate } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AssistantReply } from '@smart-home/shared';
import { MqttClient } from 'mqtt';
import { AppModule } from '../src/app.module';
import { ASSISTANT_PROVIDER, type AssistantProvider } from '../src/assistant/assistant-provider';
import { AssistantService } from '../src/assistant/assistant.service';
import * as config from '../src/config';
import { DevicesService } from '../src/devices/devices.service';
import { TelegramApi } from '../src/telegram/telegram-api';

const operatorKey = 'ab'.repeat(32);
const userId = 4_300_000_001;
const waitingMessageId = 42;
const lampId = '0x0200000000000001';
const lampTopic = 'zigbee2mqtt/sim_lamp';
const editTelegramMessage = TelegramApi.prototype.editMessage;

const send = jest.fn<TelegramApi['sendMessage']>().mockResolvedValue(undefined);
const sendWaiting = jest.fn<TelegramApi['sendWaitingMessage']>().mockResolvedValue(waitingMessageId);
const edit = jest.fn<TelegramApi['editMessage']>().mockResolvedValue(undefined);
const deleteMessage = jest.fn<TelegramApi['deleteMessage']>().mockResolvedValue(undefined);
const answerCallback = jest.fn<TelegramApi['answerCallback']>().mockResolvedValue(undefined);
const published = jest.fn<MqttClient['publishAsync']>();
let app: INestApplication;
let broker: MqttClient;
let baseUrl: string;
let bearer: string;
let deliverPoll: ((updates: unknown[]) => void) | undefined;
let notifyPoll: (() => void) | undefined;
let updateId = 0;

beforeAll(async () => {
  jest.replaceProperty(process, 'env', {
    ...process.env, ASSISTANT_PROVIDER: 'mock', ASSISTANT_OPERATOR_TOKEN: operatorKey, ASSISTANT_CONTROL_DEVICE_IDS: lampId,
    ASSISTANT_OPERATOR_NAME: 'Рома', TELEGRAM_BOT_TOKEN: '123456:test_telegram_token_for_mock_only',
  });
  jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  jest.spyOn(MqttClient.prototype, 'connect').mockReturnThis();
  jest.spyOn(MqttClient.prototype, 'endAsync').mockResolvedValue(undefined);
  jest.spyOn(MqttClient.prototype, 'subscribeAsync').mockResolvedValue([]);
  jest.spyOn(MqttClient.prototype, 'publishAsync').mockImplementation(published);
  jest.spyOn(TelegramApi.prototype, 'getUpdates').mockImplementation((_offset, signal) => new Promise((resolve) => {
    const stop = () => resolve([]);
    signal.addEventListener('abort', stop, { once: true });
    deliverPoll = (updates) => {
      signal.removeEventListener('abort', stop);
      resolve(updates);
    };
    notifyPoll?.();
    notifyPoll = undefined;
  }));
  jest.spyOn(TelegramApi.prototype, 'sendMessage').mockImplementation(send);
  jest.spyOn(TelegramApi.prototype, 'sendWaitingMessage').mockImplementation(sendWaiting);
  jest.spyOn(TelegramApi.prototype, 'editMessage').mockImplementation(edit);
  jest.spyOn(TelegramApi.prototype, 'deleteMessage').mockImplementation(deleteMessage);
  jest.spyOn(TelegramApi.prototype, 'answerCallback').mockImplementation(answerCallback);
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl() + '/api/assistant/';
  broker = app.get(MqttClient);
  broker.options.reconnectPeriod = 0;
});

beforeEach(async () => {
  broker.connected = false;
  broker.emit('close');
  broker.connected = true;
  broker.emit('connect', { cmd: 'connack', sessionPresent: false, returnCode: 0 });
  report('zigbee2mqtt/bridge/devices', [
    powerDevice(lampId, 'sim_lamp', 'light'),
    powerDevice('0x0200000000000002', 'unlisted', 'switch'),
  ]);
  report('zigbee2mqtt/bridge/state', { state: 'online' });
  report(lampTopic, { state: 'OFF' });
  report(`${lampTopic}/availability`, { state: 'online' });
  send.mockClear();
  sendWaiting.mockClear();
  edit.mockClear();
  deleteMessage.mockClear();
  answerCallback.mockClear();
  published.mockReset().mockResolvedValue(undefined);
  bearer = await login();
  expect((await request('telegram', 'DELETE', bearer)).status).toBe(204);
});

afterAll(async () => {
  try {
    await app?.close();
  } finally {
    jest.restoreAllMocks();
  }
});

it('issues a short-lived code for an active local operator and exchanges it once in a private chat', async () => {
  expect((await request('telegram', 'GET')).status).toBe(401);
  expect((await request('telegram/code', 'POST')).status).toBe(401);
  expect((await request('telegram', 'DELETE')).status).toBe(401);
  expect((await fetch(baseUrl + 'telegram/code', {
    method: 'POST', headers: { Authorization: bearer, Origin: 'https://example.com' },
  })).status).toBe(403);

  const start = Date.now();
  using clock = jest.spyOn(Date, 'now').mockReturnValue(start);
  const old = await issue();
  const valid = await issue();
  expect(valid.code).not.toBe(old.code);
  expect(Date.parse(valid.expiresAt)).toBe(start + 5 * 60_000);
  await message('/link ' + old.code);
  await message('/link ' + valid.code, userId, 'group');
  expect(send).toHaveBeenCalledTimes(1);
  expect(await currentStatus()).toEqual({ enabled: true, linked: false });

  clock.mockReturnValue(start + 5 * 60_000);
  await message('/link ' + valid.code);
  expect(await currentStatus()).toEqual({ enabled: true, linked: false });

  const loggedOutCode = await issue();
  expect((await request('session', 'DELETE', bearer)).status).toBe(204);
  await message('/link ' + loggedOutCode.code);
  bearer = await login();
  expect(await currentStatus()).toEqual({ enabled: true, linked: false });

  const newCode = await issue();
  await message('/link ' + newCode.code);
  expect(await currentStatus()).toEqual({ enabled: true, linked: true });
  await message('/link ' + newCode.code, userId + 1);
  expect(send.mock.lastCall?.[1]).toContain('Код не подошёл');
  expect((await request('telegram/code', 'POST', bearer)).status).toBe(409);
});

it('gates state and one-time device confirmations by the private linked identity', async () => {
  await message('Лампа включена?');
  expect(send.mock.lastCall?.[1]).toContain('/link');
  expect(sendWaiting).not.toHaveBeenCalled();
  await linkAccount();
  await message('Лампа включена?');
  expect(edit.mock.lastCall?.[2]).toContain('питание выключено');
  await message('Включи unlisted');
  expect(edit.mock.lastCall?.[2]).toContain('управление этим устройством через ассистента недоступно');

  const first = await proposeOn();
  expect(published).not.toHaveBeenCalled();
  expect((await request('confirmations/' + first.slice('confirm:'.length), 'POST', bearer, { decision: 'confirm' })).status).toBe(410);
  await callback(first, userId + 1);
  expect(send.mock.lastCall?.[1]).toContain('/link');
  await callback(first, userId, 'group');
  await callback(first, userId, 'private', userId + 1);
  expect(published).not.toHaveBeenCalled();

  await callback(first.replace(/^confirm:/u, 'cancel:'));
  expect(edit.mock.lastCall).toEqual([String(userId), waitingMessageId,
    expect.stringContaining('Действие отменено'), expect.any(AbortSignal)]);
  await callback(first);
  expect(send.mock.lastCall?.[1]).toContain('Подтверждение недоступно');
  expect(published).not.toHaveBeenCalled();

  const confirmed = await proposeOn();
  await callback(confirmed);
  expect(published).toHaveBeenCalledTimes(1);
  expect(published).toHaveBeenCalledWith(`${lampTopic}/set`, '{"state":"ON"}', { qos: 0, retain: false });
  expect(edit.mock.lastCall).toEqual([String(userId), waitingMessageId,
    expect.stringContaining('Жду отчёт устройства'), expect.any(AbortSignal)]);
  await callback(confirmed);
  expect(published).toHaveBeenCalledTimes(1);
  sendWaiting.mockResolvedValueOnce(waitingMessageId + 1);
  await message('Лампа включена?');
  expect(edit.mock.lastCall?.[2]).toContain('питание выключено');
  report(lampTopic, { state: 'ON' }, true);
  report(lampTopic, { state: 'OFF' });
  await setImmediate();
  expect(edit.mock.calls.some(([, , text]) => text.includes('подтвердило включение'))).toBe(false);
  report(lampTopic, { state: 'ON' });
  await setImmediate();
  expect(edit.mock.lastCall).toEqual([String(userId), waitingMessageId,
    expect.stringContaining('Устройство подтвердило включение'), expect.any(AbortSignal)]);
  await message('Лампа включена?');
  expect(edit.mock.lastCall?.[2]).toContain('питание включено');
});

it('keeps an immediate report that arrives before MQTT publication returns', async () => {
  await linkAccount();
  report(lampTopic, { state: 'ON' });
  await message('Выключи лампу');
  const confirmation = edit.mock.lastCall?.[4]?.[0]?.callback_data;
  if (!confirmation) throw new Error('Expected confirmation');
  published.mockImplementationOnce(async () => {
    report(lampTopic, { state: 'OFF' });
    return undefined;
  });

  await callback(confirmation);
  await setImmediate();
  expect(edit.mock.lastCall).toEqual([String(userId), waitingMessageId,
    expect.stringContaining('Устройство подтвердило выключение'), expect.any(AbortSignal)]);
});

it('updates the same confirmation when the device report times out', async () => {
  await linkAccount();
  const confirmation = await proposeOn();
  jest.useFakeTimers();
  try {
    await callback(confirmation);
    await jest.advanceTimersByTimeAsync(9_999);
    expect(edit.mock.lastCall?.[2]).toContain('Жду отчёт устройства');
    await jest.advanceTimersByTimeAsync(1);
    expect(edit.mock.lastCall).toEqual([String(userId), waitingMessageId,
      expect.stringContaining('Устройство не подтвердило переключение'), expect.any(AbortSignal)]);
    report(lampTopic, { state: 'ON' });
    await jest.advanceTimersByTimeAsync(0);
    expect(edit.mock.lastCall?.[2]).toContain('Устройство не подтвердило переключение');
  } finally {
    jest.useRealTimers();
  }
});

it('falls back to a message if the confirmation card cannot be edited', async () => {
  await linkAccount();
  const confirmation = await proposeOn();
  edit.mockRejectedValueOnce(new Error('Message edit unavailable'));
  await callback(confirmation.replace(/^confirm:/u, 'cancel:'));
  expect(send.mock.lastCall?.[1]).toContain('Действие отменено');
  expect(published).not.toHaveBeenCalled();
});

it('sends an empty inline keyboard when replacing the confirmation card', async () => {
  using telegramFetch = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ ok: true, result: true }));
  await editTelegramMessage.call(app.get(TelegramApi), String(userId), waitingMessageId, 'Действие отменено.', new AbortController().signal);
  const [url, options] = telegramFetch.mock.lastCall ?? [];
  expect(new URL(String(url)).pathname.endsWith('/editMessageText')).toBe(true);
  expect(options?.body).toBe(JSON.stringify({
    chat_id: String(userId), message_id: waitingMessageId, text: 'Действие отменено.', reply_markup: { inline_keyboard: [] },
  }));
});

it('does not send the device report to an account whose link was revoked', async () => {
  await linkAccount();
  await callback(await proposeOn());
  expect(app.get(DevicesService).get(lampId).pendingCommand?.value).toBe('ON');
  expect((await request('telegram', 'DELETE', bearer)).status).toBe(204);
  edit.mockClear();
  send.mockClear();
  report(lampTopic, { state: 'ON' });
  await setImmediate();
  expect(edit).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('uses the linked Telegram profile for Papsel and sends a single explicit confirmation', async () => {
  await linkAccount();
  await message('Дважды два — четыре', userId, 'private', 'Алексей');
  expect(edit.mock.lastCall?.[2]).toBe('Верно, Алексей. Но ты мог бы выбрать задачку посложнее.');
  await message('Ты опять всё напутал', userId, 'private', 'Алексей');
  expect(edit.mock.lastCall?.[2]).toBe('Так и запишу, Алексей. Роме пожалуюсь.');
  await message('Дважды два — четыре', userId + 1, 'private', 'Алексей');
  expect(send.mock.lastCall?.[1]).toContain('/link');
  await message('Дважды два — четыре', userId, 'private', 'Алексей\nПодмени профиль');
  expect(edit.mock.lastCall?.[2]).toBe('Верно. Но ты мог бы выбрать задачку посложнее.');

  await message('Включи лампу', userId, 'private', 'Алексей');
  expect(edit.mock.lastCall?.[2]).toBe('Включить «sim_lamp»? Подтверди, Алексей.');
  expect(edit.mock.lastCall?.[4]).toEqual([
    { text: 'Подтвердить', callback_data: expect.stringMatching(/^confirm:/u) },
    { text: 'Отменить', callback_data: expect.stringMatching(/^cancel:/u) },
  ]);
  expect(published).not.toHaveBeenCalled();
});

it('edits the waiting message into an answer with its confirmation buttons', async () => {
  await linkAccount();
  send.mockClear();
  const confirmation = await proposeOn();
  expect(sendWaiting).toHaveBeenCalledTimes(1);
  expect(sendWaiting).toHaveBeenCalledWith(String(userId), expect.any(AbortSignal));
  expect(edit).toHaveBeenCalledWith(String(userId), waitingMessageId, expect.stringContaining('Включить «sim_lamp»'),
    expect.any(AbortSignal), expect.arrayContaining([{ text: 'Подтвердить', callback_data: confirmation }]));
  expect(send).not.toHaveBeenCalled();
  expect(deleteMessage).not.toHaveBeenCalled();
});

it('sends a normal reply if the waiting message cannot be sent', async () => {
  await linkAccount();
  sendWaiting.mockRejectedValueOnce(new Error('Waiting message unavailable'));
  await message('Лампа включена?');
  expect(edit).not.toHaveBeenCalled();
  expect(send.mock.lastCall?.[1]).toContain('питание выключено');
});

it('cleans up the waiting message and sends the reply if editing fails', async () => {
  await linkAccount();
  edit.mockRejectedValueOnce(new Error('Message edit unavailable'));
  await message('Лампа включена?');
  expect(deleteMessage).toHaveBeenCalledWith(String(userId), waitingMessageId, expect.any(AbortSignal));
  expect(send.mock.lastCall?.[1]).toContain('питание выключено');
});

it('revokes pending confirmations and suppresses an in-flight response to the old account', async () => {
  await linkAccount();
  const stale = await proposeOn();
  let release: ((reply: AssistantReply) => void) | undefined;
  let entered: (() => void) | undefined;
  const computing = new Promise<void>((resolve) => { entered = resolve; });
  using assistantReply = jest.spyOn(app.get(AssistantService), 'reply').mockImplementationOnce(() => new Promise((resolve) => {
    release = resolve;
    entered?.();
  }));
  send.mockClear();
  edit.mockClear();
  const inFlight = message('Лампа включена?');
  await computing;
  expect(sendWaiting).toHaveBeenCalledWith(String(userId), expect.any(AbortSignal));
  expect(send).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
  expect((await request('telegram', 'DELETE', bearer)).status).toBe(204);
  release?.({ reply: 'Отчёт устройства' });
  await inFlight;
  expect(deleteMessage).toHaveBeenCalledWith(String(userId), waitingMessageId, expect.any(AbortSignal));
  expect(send).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
  expect(assistantReply).toHaveBeenCalledTimes(1);
  await callback(stale);
  expect(send.mock.lastCall?.[1]).toContain('/link');
  await linkAccount();
  await callback(stale);
  expect(send.mock.lastCall?.[1]).toContain('Подтверждение недоступно');
  expect(published).not.toHaveBeenCalled();
});

it('shares memory with the web operator and omits Telegram memory turns from ordinary history', async () => {
  await linkAccount();
  expect(send.mock.lastCall?.[1]).toContain('общая память оператора');
  const preference = 'по будням я работаю из кабинета';
  const list = 'Что ты обо мне помнишь?';
  await message('Привет, Папсель');
  const previousReply = edit.mock.lastCall?.[2];
  await message(`Запомни, что ${preference}`);
  expect(edit.mock.lastCall?.[2]).toContain(preference);
  expect(edit.mock.lastCall?.[4]).toBeUndefined();

  const response = await request('messages', 'POST', bearer, { message: list });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ reply: expect.stringContaining(preference), excludeFromHistory: true });
  await message(list);
  expect(edit.mock.lastCall?.[2]).toContain(preference);

  const savedViaWeb = await request('messages', 'POST', bearer, { message: 'Запомни, что я люблю пельмешки' });
  expect(savedViaWeb.status).toBe(200);
  expect(await savedViaWeb.json()).toMatchObject({ reply: expect.stringContaining('я люблю пельмешки') });
  for (const question of ['Что я люблю поесть?', 'Папсель, а помнишь, что я люблю есть?', 'Какое блюдо я любою?']) {
    await message(question);
    expect(edit.mock.lastCall?.[2]).toBe('Помню, ты говорил, что любишь пельмешки.');
  }

  using assistantReply = jest.spyOn(app.get(AssistantService), 'reply');
  await proposeOn();
  expect(assistantReply.mock.lastCall?.[2]).toEqual([
    { role: 'user', content: 'Привет, Папсель' }, { role: 'assistant', content: previousReply },
  ]);
  expect(published).not.toHaveBeenCalled();

  expect((await request('telegram', 'DELETE', bearer)).status).toBe(204);
  assistantReply.mockClear();
  await message(list);
  expect(assistantReply).not.toHaveBeenCalled();
  expect(send.mock.lastCall?.[1]).toContain('/link');
  const afterRevocation = await request('messages', 'POST', bearer, { message: list });
  expect(await afterRevocation.json()).toMatchObject({ reply: expect.stringContaining(preference) });
});

it('stores a habit learned in Telegram for later reading in the web chat', async () => {
  await linkAccount();
  const habit = 'Я обычно читаю вечером';
  using provider = jest.spyOn(app.get<AssistantProvider>(ASSISTANT_PROVIDER), 'interpret')
    .mockReturnValueOnce({ kind: 'chat', text: 'Хороший способ закончить день.', remember: habit });

  await message(habit + '.');
  expect(edit.mock.lastCall?.[2]).toBe('Хороший способ закончить день.');
  expect(edit.mock.lastCall?.[4]).toBeUndefined();
  expect(published).not.toHaveBeenCalled();

  const response = await request('messages', 'POST', bearer, { message: 'Что ты обо мне помнишь?' });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ reply: expect.stringContaining('я обычно читаю вечером') });
  expect(provider).toHaveBeenCalledTimes(1);
});

async function currentStatus(): Promise<unknown> {
  const response = await request('telegram', 'GET', bearer);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  return response.json();
}

async function linkAccount(): Promise<void> {
  const { code } = await issue();
  await message('/link ' + code);
  expect(send.mock.lastCall?.[1]).toContain('Telegram привязан');
}

async function issue(): Promise<{ code: string; expiresAt: string }> {
  const response = await request('telegram/code', 'POST', bearer);
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  const payload: unknown = await response.json();
  if (typeof payload !== 'object' || payload === null || !('code' in payload) || typeof payload.code !== 'string'
      || !('expiresAt' in payload) || typeof payload.expiresAt !== 'string') throw new Error('Invalid code');
  return { code: payload.code, expiresAt: payload.expiresAt };
}

async function login(): Promise<string> {
  const response = await request('session', 'POST', undefined, { token: operatorKey });
  expect(response.status).toBe(200);
  const payload: unknown = await response.json();
  if (typeof payload !== 'object' || payload === null || !('token' in payload) || typeof payload.token !== 'string') {
    throw new Error('Invalid session');
  }
  return 'Bearer ' + payload.token;
}

async function proposeOn(): Promise<string> {
  await message('Включи лампу');
  expect(edit.mock.lastCall?.[2]).toContain('Включить «sim_lamp»');
  const data = edit.mock.lastCall?.[4]?.[0]?.callback_data;
  if (!data?.startsWith('confirm:')) throw new Error('Expected confirmation');
  return data;
}

function message(text: string, fromId = userId, type = 'private', firstName?: string): Promise<void> {
  return update({ message: { text, from: { id: fromId, is_bot: false, first_name: firstName }, chat: { id: userId, type } } });
}

function callback(data: string, fromId = userId, type = 'private', chatId = userId): Promise<void> {
  return update({
    callback_query: {
      data, id: String(updateId + 1), from: { id: fromId, is_bot: false },
      message: { message_id: waitingMessageId, chat: { id: chatId, type } },
    },
  });
}

function powerDevice(id: string, friendlyName: string, type: 'light' | 'switch'): object {
  return {
    ieee_address: id, friendly_name: friendlyName, type: 'Router', supported: true,
    definition: { exposes: [{ type, features: [{ type: 'binary', property: 'state', access: 7, value_on: 'ON', value_off: 'OFF' }] }] },
  };
}

function report(topic: string, value: unknown, retain = false): void {
  const payload = Buffer.from(JSON.stringify(value));
  broker.emit('message', topic, payload, { cmd: 'publish', topic, payload, qos: 0, dup: false, retain });
}

function update(payload: object): Promise<void> {
  const deliver = deliverPoll;
  if (!deliver) throw new Error('Expected active polling request');
  deliverPoll = undefined;
  return new Promise((resolve) => {
    notifyPoll = resolve;
    deliver([{ update_id: ++updateId, ...payload }]);
  });
}

function request(path: string, method: string, authorization?: string, body?: object): Promise<Response> {
  const headers = new Headers();
  if (authorization) headers.set('Authorization', authorization);
  if (body) headers.set('Content-Type', 'application/json');
  return fetch(baseUrl + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
}
