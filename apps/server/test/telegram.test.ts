import 'reflect-metadata';
import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AssistantReply, DeviceView } from '@smart-home/shared';
import { MqttClient } from 'mqtt';
import { AppModule } from '../src/app.module';
import { AssistantService } from '../src/assistant/assistant.service';
import * as config from '../src/config';
import { DevicesService } from '../src/devices/devices.service';
import { TelegramApi } from '../src/telegram/telegram-api';

const operatorKey = 'ab'.repeat(32);
const userId = 4_300_000_001;
const waitingMessageId = 42;
const lamp: DeviceView = {
  id: '0x0200000000000001', friendlyName: 'sim_lamp', kind: 'light', model: null,
  availability: 'online', reportedState: { state: 'OFF' }, pendingCommand: null,
  capabilities: [{ property: 'state', type: 'binary', reported: true, writable: true, values: ['ON', 'OFF'] }],
};
const unlisted: DeviceView = { ...lamp, id: '0x0200000000000002', friendlyName: 'unlisted', kind: 'switch' };

const send = jest.fn<TelegramApi['sendMessage']>().mockResolvedValue(undefined);
const sendWaiting = jest.fn<TelegramApi['sendWaitingMessage']>().mockResolvedValue(waitingMessageId);
const edit = jest.fn<TelegramApi['editMessage']>().mockResolvedValue(undefined);
const deleteMessage = jest.fn<TelegramApi['deleteMessage']>().mockResolvedValue(undefined);
const answerCallback = jest.fn<TelegramApi['answerCallback']>().mockResolvedValue(undefined);
const dispatch = jest.fn<DevicesService['dispatchPowerAction']>().mockResolvedValue('accepted');
let app: INestApplication;
let baseUrl: string;
let bearer: string;
let reportedLamp: DeviceView;
let deliverPoll: ((updates: unknown[]) => void) | undefined;
let notifyPoll: (() => void) | undefined;
let updateId = 0;

beforeAll(async () => {
  jest.replaceProperty(process, 'env', {
    ...process.env, ASSISTANT_PROVIDER: 'mock', ASSISTANT_OPERATOR_TOKEN: operatorKey, ASSISTANT_CONTROL_DEVICE_IDS: lamp.id,
    ASSISTANT_OPERATOR_NAME: 'Рома', TELEGRAM_BOT_TOKEN: '123456:test_telegram_token_for_mock_only',
  });
  jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  jest.spyOn(MqttClient.prototype, 'connect').mockReturnThis();
  jest.spyOn(MqttClient.prototype, 'endAsync').mockResolvedValue(undefined);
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
  const devices = app.get(DevicesService);
  jest.spyOn(devices, 'snapshot').mockImplementation(() => ({ revision: 1, devices: [reportedLamp, unlisted] }));
  jest.spyOn(devices, 'dispatchPowerAction').mockImplementation(dispatch);
});

beforeEach(async () => {
  reportedLamp = lamp;
  send.mockClear();
  sendWaiting.mockClear();
  edit.mockClear();
  deleteMessage.mockClear();
  answerCallback.mockClear();
  dispatch.mockClear();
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
  expect(dispatch).not.toHaveBeenCalled();
  expect((await request('confirmations/' + first.slice('confirm:'.length), 'POST', bearer, { decision: 'confirm' })).status).toBe(410);
  await callback(first, userId + 1);
  expect(send.mock.lastCall?.[1]).toContain('/link');
  await callback(first, userId, 'group');
  await callback(first, userId, 'private', userId + 1);
  expect(dispatch).not.toHaveBeenCalled();

  await callback(first.replace(/^confirm:/u, 'cancel:'));
  expect(send.mock.lastCall?.[1]).toContain('Действие отменено');
  await callback(first);
  expect(send.mock.lastCall?.[1]).toContain('Подтверждение недоступно');
  expect(dispatch).not.toHaveBeenCalled();

  const confirmed = await proposeOn();
  await callback(confirmed);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith({ deviceId: lamp.id, value: 'ON' });
  expect(send.mock.lastCall?.[1]).toContain('после отчёта устройства');
  await callback(confirmed);
  expect(dispatch).toHaveBeenCalledTimes(1);
  await message('Лампа включена?');
  expect(edit.mock.lastCall?.[2]).toContain('питание выключено');
  reportedLamp = { ...lamp, reportedState: { state: 'ON' } };
  await message('Лампа включена?');
  expect(edit.mock.lastCall?.[2]).toContain('питание включено');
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
  expect(dispatch).not.toHaveBeenCalled();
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
  expect(dispatch).not.toHaveBeenCalled();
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
    callback_query: { data, id: String(updateId + 1), from: { id: fromId, is_bot: false }, message: { chat: { id: chatId, type } } },
  });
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
