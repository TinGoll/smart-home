import 'reflect-metadata';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AssistantHistoryMessage } from '@smart-home/shared';
import { MqttClient } from 'mqtt';
import { AppModule } from '../src/app.module';
import { AssistantMemoryService } from '../src/assistant/assistant-memory.service';
import * as config from '../src/config';

const operatorKey = 'ab'.repeat(32);
const localFetch = globalThis.fetch;
const preference = 'вечером мне нравится мягкий свет в гостиной';
const remember = `Запомни, что ${preference}`;
const list = 'Что ты обо мне помнишь?';
const published = jest.fn<MqttClient['publishAsync']>();

let app: INestApplication | undefined;
let origin: string;

beforeEach(() => {
  jest.replaceProperty(process, 'env', {
    ...process.env,
    ASSISTANT_PROVIDER: 'mock',
    ASSISTANT_OPERATOR_TOKEN: operatorKey,
    ASSISTANT_CONTROL_DEVICE_IDS: '0x0200000000000001',
    TELEGRAM_BOT_TOKEN: '',
  });
  delete process.env.ASSISTANT_MEMORY_OPENROUTER;
  jest.spyOn(MqttClient.prototype, 'connect').mockReturnThis();
  jest.spyOn(MqttClient.prototype, 'endAsync').mockResolvedValue(undefined);
  jest.spyOn(MqttClient.prototype, 'subscribeAsync').mockResolvedValue([]);
  published.mockReset().mockResolvedValue(undefined);
  jest.spyOn(MqttClient.prototype, 'publishAsync').mockImplementation(published);
});

afterEach(async () => {
  try {
    await closeApp();
  } finally {
    jest.restoreAllMocks();
  }
});

it('uses a durable operator identity and supports reading, editing and forgetting from new sessions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'smart-home-assistant-memory-'));
  const file = join(directory, 'assistant.sqlite');
  using database = jest.spyOn(config, 'readSqlitePath').mockReturnValue(file);
  try {
    await startApp();
    const start = Date.now();
    using clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    const oldToken = await login();
    await expect(localReply(remember, oldToken)).resolves.toContain(`№1 — ${preference}`);
    await expect(localReply(remember, oldToken)).resolves.toContain(`№1 — ${preference}`);
    await expect(localReply('Запомни, что ' + 'д'.repeat(201), oldToken)).resolves.toContain('от 1 до 200');
    await expect(localReply('Запомни, что.', oldToken)).resolves.toContain('Попробуй');
    await expect(localReply('Исправь запись 1:', oldToken)).resolves.toContain('Попробуй');
    expect(published).not.toHaveBeenCalled();

    clock.mockReturnValue(start + 15 * 60_000);
    await expect(localReply('Забудь запись 1', oldToken, true)).resolves.toContain('Войди');
    await expect(localReply(list, undefined, true)).resolves.not.toContain(preference);

    await closeApp();
    await startApp();
    await expect(localReply(list, oldToken, true)).resolves.not.toContain(preference);
    const newToken = await login();
    await expect(localReply(list, newToken)).resolves.toContain(`№1 — ${preference}`);
    const updated = 'вечером мне нравится тёплый свет';
    await expect(localReply(`Исправь запись №1: ${updated}`, newToken)).resolves.toContain(`№1 — ${updated}`);
    await expect(localReply(list, newToken)).resolves.not.toContain(preference);
    await expect(localReply('Забудь запись 1', newToken)).resolves.toContain('Забыл запись №1.');
    await expect(localReply('Забудь запись 1', newToken)).resolves.toContain('не найдена');
    await expect(localReply(list, newToken)).resolves.toContain('ничего не записано');
    expect(await localReply(remember, newToken)).not.toContain('№1 —');
    expect((await request('session', 'DELETE', newToken)).status).toBe(204);
    await expect(localReply(list, newToken, true)).resolves.not.toContain(preference);
    expect(database).toHaveBeenCalledTimes(2);
  } finally {
    await closeApp();
    await Promise.all([file, file + '-wal', file + '-shm', file + '-journal'].map((path) => rm(path, { force: true })));
    await rmdir(directory);
  }
});

it('enforces the 50-record limit under concurrent inserts and returns eight entries per page', async () => {
  using database = jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  await startApp();
  const token = await login();
  const original = await localReply(remember, token);
  const replies = await Promise.all(Array.from({ length: 51 }, (_, index) => localReply(`Запомни, что факт ${index}`, token)));
  expect(replies.filter((reply) => reply.includes('Запомнил.'))).toHaveLength(49);
  expect(replies.filter((reply) => reply.includes('Память заполнена'))).toHaveLength(2);
  expect(await localReply(remember, token)).toBe(original);

  const firstPage = await localReply(list, token);
  const secondPage = await localReply('Покажи память, страница 2', token);
  const seventhPage = await localReply('Покажи память, страница 7', token);
  const numbers = (reply: string) => reply.match(/^№\d+/gmu) ?? [];
  expect(numbers(firstPage)).toHaveLength(8);
  expect(numbers(secondPage)).toHaveLength(8);
  expect(numbers(seventhPage)).toHaveLength(2);
  expect(new Set([...numbers(firstPage), ...numbers(secondPage), ...numbers(seventhPage)]).size).toBe(18);
  expect(firstPage).toContain('страница 2');
  expect(seventhPage).not.toContain('страница 8');
  await expect(localReply('Покажи память, страница 8', token)).resolves.toContain('записей нет');
  expect(database).toHaveBeenCalledTimes(1);
});

it.each(['mock', 'openrouter'])('recalls saved likes without sending the question or notes to a provider (%s)', async (providerName) => {
  process.env.ASSISTANT_PROVIDER = providerName;
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
  using database = jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  using provider = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected outbound fetch'));
  await startApp();
  const token = await login();
  const question = 'Какое блюдо я люблю?';
  await localReply('Запомни, что я работаю из кабинета', token);
  await expect(localReply(question, token)).resolves.toBe('Пока не помню, что ты любишь. Скажи «Запомни, что…», и я буду помнить.');
  await localReply('Запомни, что я люблю пельмешки', token);
  await expect(localReply(question, undefined, true)).resolves.not.toContain('пельмешки');

  for (const phrase of [
    question,
    'Какое блюдо я любою?',
    'Что я люблю?',
    'Что я люблю поесть?',
    'Что я люблю есть?',
    'Что я люблю кушать?',
    'Что я люблю из еды?',
    'Что из еды я люблю?',
    'Папсель, а помнишь, что я люблю поесть?',
    'А что я люблю есть, Папсель?',
    'Помнишь ли ты, какое у меня любимое блюдо?',
  ]) {
    await expect(localReply(phrase, token)).resolves.toBe('Помню, ты говорил, что любишь пельмешки.');
  }
  await localReply('Запомни, что я люблю читать', token);
  const ambiguous = await localReply(question, token);
  expect(ambiguous).toBe('Помню, ты говорил, что любишь читать. Ещё ты говорил, что любишь пельмешки. '
    + 'Чтобы я запомнил любимое блюдо, скажи «Запомни, что моё любимое блюдо — …».');

  await localReply('Запомни, что моё любимое блюдо — вареники', token);
  const explicit = await localReply('Какое моё любимое блюдо?', token);
  expect(explicit).toBe('Помню, ты говорил, что твоё любимое блюдо — вареники.');
  expect(provider).not.toHaveBeenCalled();
  expect(database).toHaveBeenCalledTimes(1);
});

it.each([undefined, 'true'])('sends only opted-in, relevant preferences to OpenRouter (%s)', async (setting) => {
  process.env.ASSISTANT_PROVIDER = 'openrouter';
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
  if (setting) process.env.ASSISTANT_MEMORY_OPENROUTER = setting;
  using database = jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  using provider = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => cloudResponse());
  await startApp();
  const token = await login();
  await localReply('Запомни, что я люблю пельмешки', token);
  const directQuestion = 'Что я люблю поесть?';
  const recalled = await localReply(directQuestion, token);
  expect(recalled).toBe('Помню, ты говорил, что любишь пельмешки.');
  const stored = await localReply(remember, token);
  const listed = await localReply(list, token);
  const otherPreferences = ['свет для коридора', 'свет возле стола', 'свет с таймером', 'свет на крыльце', 'чай без сахара'];
  for (const note of otherPreferences) await localReply(`Запомни, что ${note}`, token);
  expect(provider).not.toHaveBeenCalled();

  const before = { role: 'assistant', content: 'Действие отменено.' } as const;
  const ordinaryReply = { role: 'assistant', content: 'Помню, мы обсуждали каталог.' } as const;
  const after = { role: 'user', content: 'Поговорим о доме' } as const;
  const history: AssistantHistoryMessage[] = [
    before,
    // An older HTTP client may include both sides of a local memory turn or a reply without its question.
    { role: 'user', content: remember },
    { role: 'assistant', content: stored },
    { role: 'assistant', content: listed },
    { role: 'assistant', content: recalled },
    { role: 'user', content: directQuestion },
    ordinaryReply,
    after,
  ];
  const ongoing = 'Какой свет выбрать вечером в гостиной?';
  await expect(askCloud(ongoing, token, history)).resolves.toEqual({
    reply: 'Есть идея.', ...(setting ? { usedSavedPreferences: true } : {}),
  });
  const body = provider.mock.lastCall?.[1]?.body;
  if (typeof body !== 'string') throw new Error('Expected OpenRouter payload');
  const preferences = setting ? [expect.objectContaining({
    role: 'user', content: expect.stringContaining(`Сохранённые предпочтения в JSON: ["${preference}",`),
  })] : [];
  expect(JSON.parse(body)).toMatchObject({ messages: [
    { role: 'system', content: expect.any(String) }, before, ordinaryReply, after, ...preferences, { role: 'user', content: ongoing },
  ] });
  expect(body).not.toContain('чай без сахара');
  expect(otherPreferences.slice(0, 4).filter((note) => body.includes(note))).toHaveLength(setting ? 2 : 0);
  expect(body).not.toContain(remember);
  expect(body).not.toContain(directQuestion);
  expect(body).not.toContain(recalled);
  expect(body).not.toContain('пельмешки');
  expect(body).not.toContain('Запись №');

  await askCloud('Что мне почитать?', token);
  expect(provider.mock.lastCall?.[1]?.body).not.toContain('Сохранённые предпочтения');
  await askCloud(ongoing);
  expect(provider.mock.lastCall?.[1]?.body).not.toContain(preference);
  expect(provider).toHaveBeenCalledTimes(3);
  expect(database).toHaveBeenCalledTimes(1);
});

it('does not send saved preferences if the operator session expires during lookup', async () => {
  process.env.ASSISTANT_PROVIDER = 'openrouter';
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
  process.env.ASSISTANT_MEMORY_OPENROUTER = 'true';
  using database = jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  using provider = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => cloudResponse());
  const application = await startApp();
  const start = Date.now();
  using clock = jest.spyOn(Date, 'now').mockReturnValue(start);
  const token = await login();
  using lookup = jest.spyOn(application.get(AssistantMemoryService), 'preferencesFor').mockImplementationOnce(async () => {
    clock.mockReturnValue(start + 15 * 60_000);
    return [preference];
  });

  await expect(askCloud('Какой свет выбрать вечером?', token)).resolves.toEqual({ reply: 'Есть идея.' });
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(provider.mock.lastCall?.[1]?.body).not.toContain(preference);
  expect(database).toHaveBeenCalledTimes(1);
});

it('automatically saves a recurring habit once and ordinary chat continues without a confirmation', async () => {
  process.env.ASSISTANT_PROVIDER = 'openrouter';
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
  using database = jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  const habit = 'По пятницам я обычно ужинаю пельмешками';
  using provider = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => cloudResponse(habit));
  const application = await startApp();
  const token = await login();

  const replies = await Promise.all([askCloud(habit + '.', token), askCloud(habit + '.', token)]);
  expect(replies).toEqual([{ reply: 'Есть идея.' }, { reply: 'Есть идея.' }]);
  const stored = await localReply(list, token);
  expect(stored.match(/по пятницам я обычно ужинаю пельмешками/gu)).toHaveLength(1);
  await expect(localReply('Что я люблю поесть?', token)).resolves.toBe('Помню, ты говорил, что по пятницам ты обычно ужинаешь пельмешками.');
  await expect(application.get(AssistantMemoryService).preferencesFor('Что бы поесть?'))
    .resolves.toEqual(['по пятницам я обычно ужинаю пельмешками']);
  expect(provider).toHaveBeenCalledTimes(2);
  const requestBody = provider.mock.lastCall?.[1]?.body;
  if (typeof requestBody !== 'string') throw new Error('Expected OpenRouter payload');
  expect(JSON.parse(requestBody)).toMatchObject({ response_format: { json_schema: { schema: {
    required: expect.arrayContaining(['remember']), properties: { remember: { type: ['string', 'null'] } },
  } } } });
  expect(database).toHaveBeenCalledTimes(1);
});

it('ignores unsafe or unsupported auto-memory suggestions and keeps the chat reply', async () => {
  process.env.ASSISTANT_PROVIDER = 'openrouter';
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
  using database = jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  using provider = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected outbound fetch'));
  await startApp();
  const token = await login();

  const rejected = [
    { message: 'Сегодня хочу пельмешки.', candidate: null },
    { message: 'Я люблю настольные игры.', candidate: null },
    { message: 'Что готовим?', candidate: 'Я люблю читать', history: [{ role: 'user', content: 'Я люблю читать' }] },
    { message: 'Я обычно ужинаю дома. Это шутка.', candidate: 'Я обычно ужинаю дома' },
    { message: 'Я обычно принимаю лекарство вечером.', candidate: 'Я обычно принимаю лекарство вечером' },
    { message: 'Я предпочитаю пароль Весна.', candidate: 'Я предпочитаю пароль Весна' },
    { message: 'Ты думаешь, что я люблю пельмешки?', candidate: 'Ты думаешь, что я люблю пельмешки' },
    { message: 'Не запоминай. Я люблю пельмешки.', candidate: 'Я люблю пельмешки' },
    { message: 'Я люблю читать.', candidate: { text: 'Я люблю читать' } },
  ] satisfies { message: string; candidate: unknown; history?: AssistantHistoryMessage[] }[];
  for (const { message, candidate, history } of rejected) {
    provider.mockResolvedValueOnce(cloudResponse(candidate));
    await expect(askCloud(message, token, history)).resolves.toEqual({ reply: 'Есть идея.' });
  }

  provider.mockResolvedValueOnce(cloudResponse('Я люблю чай'));
  await expect(askCloud('Я люблю чай.')).resolves.toEqual({ reply: 'Есть идея.' });
  await expect(localReply(list, token)).resolves.toContain('ничего не записано');
  expect(published).not.toHaveBeenCalled();
  expect(database).toHaveBeenCalledTimes(1);
});

it('does not save a habit when the operator session expires during a cloud reply', async () => {
  process.env.ASSISTANT_PROVIDER = 'openrouter';
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
  using database = jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  const start = Date.now();
  using clock = jest.spyOn(Date, 'now').mockReturnValue(start);
  using provider = jest.spyOn(globalThis, 'fetch').mockImplementationOnce(async () => {
    clock.mockReturnValue(start + 15 * 60_000);
    return cloudResponse('Я люблю чай');
  });
  await startApp();
  const token = await login();

  await expect(askCloud('Я люблю чай.', token)).resolves.toEqual({ reply: 'Есть идея.' });
  await expect(localReply(list, await login())).resolves.toContain('ничего не записано');
  expect(provider).toHaveBeenCalledTimes(1);
  expect(database).toHaveBeenCalledTimes(1);
});

function cloudResponse(remember?: unknown): Response {
  return Response.json({ choices: [{ finish_reason: 'stop', message: {
    role: 'assistant', content: JSON.stringify({ kind: 'chat', text: 'Есть идея.', query: null, value: null, remember }),
  } }] });
}

async function startApp(): Promise<INestApplication> {
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  return app;
}

async function closeApp(): Promise<void> {
  await app?.close();
  app = undefined;
}

async function login(): Promise<string> {
  const response = await request('session', 'POST', undefined, { token: operatorKey });
  expect(response.status).toBe(200);
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null || !('token' in body) || typeof body.token !== 'string') {
    throw new Error('Expected operator token');
  }
  return body.token;
}

async function localReply(message: string, token?: string, requiresOperator?: true): Promise<string> {
  const response = await request('messages', 'POST', token, { message });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = await response.json();
  expect(body).toEqual({ reply: expect.any(String), excludeFromHistory: true, ...(requiresOperator ? { requiresOperator } : {}) });
  if (typeof body !== 'object' || body === null || !('reply' in body) || typeof body.reply !== 'string') {
    throw new Error('Expected memory reply');
  }
  return body.reply;
}

async function askCloud(message: string, token?: string, history?: AssistantHistoryMessage[]): Promise<unknown> {
  const response = await request('messages', 'POST', token, { message, history });
  expect(response.status).toBe(200);
  return response.json();
}

function request(path: string, method: string, token?: string, body?: object): Promise<Response> {
  const headers = new Headers();
  if (token) headers.set('Authorization', 'Bearer ' + token);
  if (body) headers.set('Content-Type', 'application/json');
  return localFetch(`${origin}/api/assistant/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
}
