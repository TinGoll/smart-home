import 'reflect-metadata';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { Logger, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MqttClient } from 'mqtt';
import { EventEmitter, once } from 'node:events';
import { AppModule } from '../src/app.module';
import { AssistantService } from '../src/assistant/assistant.service';
import * as config from '../src/config';
import { DevicesService } from '../src/devices/devices.service';
import { HomeSettingsService } from '../src/home-settings/home-settings.service';

const providerKey = 'test-openrouter-key';
const operatorKey = 'ab'.repeat(32);
const lampId = '0x0200000000000001';
const otherLampId = '0x0200000000000002';
const sensorId = '0x0200000000000003';
const lampTopic = 'zigbee2mqtt/sim_lamp';
const sensorTopic = 'zigbee2mqtt/sim_temperature';
const localFetch = globalThis.fetch;
const providerFetch = jest.fn<typeof fetch>();
const published = jest.fn<MqttClient['publishAsync']>();

let app: INestApplication;
let origin: string;
let broker: MqttClient;

beforeEach(async () => {
  providerFetch.mockReset().mockRejectedValue(new Error('Unexpected outbound fetch'));
  published.mockReset().mockResolvedValue(undefined);
  jest.spyOn(globalThis, 'fetch').mockImplementation(providerFetch);
  jest.replaceProperty(process, 'env', {
    ...process.env,
    ASSISTANT_PROVIDER: 'openrouter',
    OPENROUTER_API_KEY: providerKey,
    ASSISTANT_OPERATOR_TOKEN: operatorKey,
    ASSISTANT_CONTROL_DEVICE_IDS: lampId,
    ASSISTANT_DIRECT_CONTROL: undefined,
    ASSISTANT_OPERATOR_NAME: 'Алексей',
  });
  jest.spyOn(config, 'readSqlitePath').mockReturnValue(':memory:');
  jest.spyOn(MqttClient.prototype, 'connect').mockReturnThis();
  jest.spyOn(MqttClient.prototype, 'endAsync').mockResolvedValue(undefined);
  jest.spyOn(MqttClient.prototype, 'subscribeAsync').mockResolvedValue([]);
  jest.spyOn(MqttClient.prototype, 'publishAsync').mockImplementation(published);
  await startApp();
});

async function startApp(): Promise<void> {
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  broker = app.get(MqttClient);
  broker.connected = true;
  broker.emit('connect', { cmd: 'connack', sessionPresent: false, returnCode: 0 });
  report('zigbee2mqtt/bridge/devices', [
    light(lampId, 'sim_lamp'),
    light(otherLampId, 'other_lamp'),
    {
      ieee_address: sensorId, friendly_name: 'sim_temperature', type: 'EndDevice', supported: true,
      definition: { exposes: [{ type: 'numeric', property: 'temperature', access: 1 }] },
    },
  ]);
  report('zigbee2mqtt/bridge/state', { state: 'online' });
  report(`${lampTopic}/availability`, { state: 'online' });
  report('zigbee2mqtt/other_lamp/availability', { state: 'online' });
  report(`${sensorTopic}/availability`, { state: 'online' });
  report(lampTopic, { state: 'OFF' });
  report(sensorTopic, { temperature: 22.5 });

  const settings = app.get(HomeSettingsService);
  const kitchen = await settings.createRoom('Кухня');
  await settings.saveDevicePreferences(lampId, { roomId: kitchen.id, displayName: 'Люстра' });
  await settings.saveDevicePreferences(sensorId, { roomId: kitchen.id, displayName: 'Термометр' });
}

async function startDirectControl(): Promise<void> {
  await app.close();
  process.env.ASSISTANT_DIRECT_CONTROL = 'true';
  delete process.env.ASSISTANT_OPERATOR_TOKEN;
  await startApp();
}

afterEach(async () => {
  try {
    await app?.close();
  } finally {
    jest.restoreAllMocks();
  }
});

it('answers conversational follow-ups and sends each history entry with its own role', async () => {
  const reply = 'Привет! Чем заняться вечером?';
  providerFetch
    .mockResolvedValueOnce(classification({ kind: 'chat', text: reply }))
    .mockResolvedValueOnce(classification({ kind: 'chat', text: 'Можно почитать книгу.' }));

  expect(await ask({ message: 'Привет!' })).toEqual({ reply });
  const history = [{ role: 'user', content: 'Привет!' }, { role: 'assistant', content: reply }];
  const message = 'Предложи занятие';
  expect(await ask({ message, history })).toEqual({ reply: 'Можно почитать книгу.' });

  expect(providerFetch).toHaveBeenCalledTimes(2);
  const [url, options] = providerFetch.mock.calls[1] ?? [];
  expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
  expect(new Headers(options?.headers).get('Authorization')).toBe(`Bearer ${providerKey}`);
  expect(options?.method).toBe('POST');
  expect(options?.redirect).toBe('error');
  if (typeof options?.body !== 'string') throw new Error('Expected JSON request body');
  expect(JSON.parse(options.body)).toMatchObject({
    model: 'openai/gpt-6-luna',
    stream: false,
    reasoning: { effort: 'none' },
    provider: { require_parameters: true },
    response_format: { type: 'json_schema', json_schema: { strict: true } },
    messages: [
      { role: 'system', content: expect.any(String) },
      ...history,
      { role: 'user', content: message },
    ],
  });
  expect(options.body).not.toContain(operatorKey);
  expect(published).not.toHaveBeenCalled();
});

it('answers direct status questions from live reports when OpenRouter is unavailable', async () => {
  expect(await ask({ message: 'Что с лампой?' })).toEqual({ reply: expect.stringContaining('несколько устройств') });
  expect(await ask({ message: 'Что со светом на кухне?' })).toEqual({ reply: '«Люстра» (Кухня) — питание выключено.' });
  report(lampTopic, { state: 'ON' });
  expect(await ask({ message: 'Что с лампочкой на кухне?' })).toEqual({ reply: '«Люстра» (Кухня) — питание включено.' });
  expect(await ask({ message: 'Что с температурой?' })).toEqual({ reply: '«Термометр» (Кухня) — 22,5 °C.' });
  expect(providerFetch).not.toHaveBeenCalled();
  expect(published).not.toHaveBeenCalled();
});

it('grounds follow-up reads in the current report and handles unresolved or ambiguous device references', async () => {
  providerFetch
    .mockResolvedValueOnce(classification({ kind: 'temperature', query: 'на кухне' }))
    .mockResolvedValueOnce(classification({ kind: 'clarification' }));
  const initial = 'Какая температура на кухне?';
  const initialReply = '«Термометр» (Кухня) — 22,5 °C.';
  expect(await ask({ message: initial })).toEqual({ reply: initialReply });

  report(sensorTopic, { temperature: 24.75 });
  expect(await ask({
    message: 'А сейчас?',
    history: [{ role: 'user', content: initial }, { role: 'assistant', content: initialReply }],
  })).toEqual({ reply: '«Термометр» (Кухня) — 24,75 °C.' });
  expect(await ask({ message: 'А она включена?' })).toEqual({ reply: expect.stringContaining('Уточни') });
  expect(await ask({ message: 'Лампа включена?' })).toEqual({ reply: expect.stringContaining('несколько устройств') });
  expect(providerFetch).toHaveBeenCalledTimes(2);
  expect(published).not.toHaveBeenCalled();
});

it('reads fresh measurements after a greeting even when the cloud goes offline', async () => {
  const greeting = 'Привет! Чем могу помочь?';
  providerFetch.mockResolvedValueOnce(classification({ kind: 'chat', text: greeting }))
    .mockRejectedValue(new Error('Cloud offline'));
  expect(await ask({ message: 'Привет' })).toEqual({ reply: greeting });
  const history = [{ role: 'user', content: 'Привет' }, { role: 'assistant', content: greeting }];
  expect(await ask({ message: 'Какая температура?', history })).toEqual({ reply: '«Термометр» (Кухня) — 22,5 °C.' });
  report(sensorTopic, { temperature: 24.75 });
  expect(await ask({ message: 'Сколько градусов на кухне?', history })).toEqual({
    reply: '«Термометр» (Кухня) — 24,75 °C.',
  });
  expect(await ask({ message: 'Люстра включена?', history })).toEqual({ reply: '«Люстра» (Кухня) — питание выключено.' });
  expect(await ask({ message: 'Лампа в гараже включена?', history })).toEqual({ reply: expect.stringContaining('Не нашлось') });
  expect(providerFetch).toHaveBeenCalledTimes(1);
  expect(published).not.toHaveBeenCalled();
});

it('keeps general temperature and conversational questions on the cloud route', async () => {
  providerFetch.mockResolvedValueOnce(classification({ kind: 'chat', text: 'При нормальном давлении вода кипит при 100 °C.' }))
    .mockResolvedValueOnce(classification({ kind: 'chat', text: 'Давайте придумаем историю.' }));
  expect(await ask({ message: 'Какая температура кипения воды?' })).toEqual({ reply: expect.stringContaining('100 °C') });
  expect(await ask({ message: 'Включи воображение' })).toEqual({ reply: 'Давайте придумаем историю.' });
  expect(providerFetch).toHaveBeenCalledTimes(2);
  expect(published).not.toHaveBeenCalled();
});

it('returns a clarification when OpenRouter includes text with a request to help with the light', async () => {
  providerFetch.mockImplementation(async () => classification({
    kind: 'clarification', text: 'Хочешь, чтобы я включил свет в холле?', remember: null,
  }));

  const message = 'Хорошо, что то темно мне в холле, помоги плз';
  expect(await ask({ message })).toEqual({ reply: expect.stringContaining('Уточни') });
  expect(providerFetch).toHaveBeenCalledTimes(1);
  expect(published).not.toHaveBeenCalled();
});

it('prepares a hall light command from a request for help only after operator login', async () => {
  const settings = app.get(HomeSettingsService);
  const hall = await settings.createRoom('Холл');
  await settings.saveDevicePreferences(lampId, { roomId: hall.id, displayName: 'Люстра' });
  providerFetch.mockImplementation(async () => classification({
    kind: 'set-power', query: 'лампа в холле', value: 'ON', remember: null,
  }));

  const message = 'Хорошо, что то темно мне в холле, помоги плз';
  expect(await ask({ message })).toEqual({ reply: expect.any(String), requiresOperator: true });
  const token = await login();
  expect(await ask({ message }, token)).toMatchObject({
    proposal: { device: '«Люстра» (Холл)', value: 'ON' },
  });
  expect(published).not.toHaveBeenCalled();
});

it('reports direct power changes from the device without an operator key or confirmation', async () => {
  await startDirectControl();
  const on = { kind: 'set-power', query: 'Люстра', value: 'ON', remember: null };
  providerFetch.mockImplementation(async () => classification(on));

  expect(await ask({ message: 'Что я люблю поесть?' })).toMatchObject({ requiresOperator: true });
  expect(providerFetch).not.toHaveBeenCalled();
  const message = 'Включи Люстру';
  expect(await app.get(AssistantService).reply(message, Symbol())).toMatchObject({ requiresOperator: true });
  expect(published).not.toHaveBeenCalled();

  const events = new EventEmitter();
  const sent = once(events, 'sent');
  published.mockImplementationOnce(async () => {
    events.emit('sent');
    return undefined;
  });
  const response = ask({ message });
  await sent;
  expect(published).toHaveBeenCalledTimes(1);
  expect(published).toHaveBeenCalledWith(`${lampTopic}/set`, '{"state":"ON"}', { qos: 0, retain: false });
  expect(await ask({ message: 'Люстра включена?' })).toEqual({ reply: '«Люстра» (Кухня) — питание выключено.' });
  report(lampTopic, { state: 'ON' });
  expect(await response).toEqual({ reply: '«Люстра» (Кухня) — Устройство подтвердило включение.' });
  expect(await ask({ message })).toEqual({ reply: expect.stringContaining('уже показывает нужное состояние') });

  providerFetch.mockResolvedValueOnce(classification({ ...on, value: 'OFF' }));
  published.mockImplementationOnce(async () => {
    report(lampTopic, { state: 'OFF' });
    return undefined;
  });
  expect(await ask({ message: 'Выключи Люстру' })).toEqual({ reply: '«Люстра» (Кухня) — Устройство подтвердило выключение.' });

  providerFetch.mockResolvedValueOnce(classification({ ...on, query: 'other_lamp' }));
  expect(await ask({ message: 'Включи other_lamp' })).toEqual({ reply: expect.stringContaining('управление этим устройством через ассистента недоступно') });
  report(`${lampTopic}/availability`, { state: 'offline' });
  expect(await ask({ message })).toEqual({ reply: expect.stringContaining('устройство не в сети') });
  expect(published).toHaveBeenCalledTimes(2);
});

it('returns an unconfirmed result when a direct command never receives the requested state', async () => {
  await startDirectControl();
  providerFetch.mockResolvedValueOnce(classification({ kind: 'set-power', query: 'Люстра', value: 'ON' }));
  const events = new EventEmitter();
  const sent = once(events, 'sent');
  published.mockImplementationOnce(async () => {
    events.emit('sent');
    return undefined;
  });
  const start = Date.now();
  using clock = jest.spyOn(Date, 'now').mockReturnValue(start);

  const response = ask({ message: 'Включи Люстру' });
  await sent;
  report(lampTopic, { state: 'OFF' });
  const devices = app.get(DevicesService);
  clock.mockReturnValue(start + 9_999);
  expect(devices.get(lampId).pendingCommand?.value).toBe('ON');
  clock.mockReturnValue(start + 10_000);
  expect(devices.get(lampId).pendingCommand).toBeNull();
  expect(await response).toEqual({ reply: '«Люстра» (Кухня) — Устройство не подтвердило переключение.' });
  expect(published).toHaveBeenCalledTimes(1);
});

it('limits model-suggested writes to authorized, allowlisted, explicitly confirmed actions', async () => {
  const message = 'Включи её';
  const history = [{ role: 'assistant', content: 'Мы обсуждали люстру на кухне.' }];
  const allowed = { kind: 'set-power', query: 'Люстра на кухне', value: 'ON' };
  providerFetch
    .mockResolvedValueOnce(classification(allowed))
    .mockResolvedValueOnce(classification({ ...allowed, query: 'other_lamp' }))
    .mockResolvedValueOnce(classification({ ...allowed, query: 'лампа' }))
    .mockResolvedValueOnce(classification(allowed))
    .mockResolvedValueOnce(classification(allowed));

  expect(await ask({ message, history })).toEqual({ reply: expect.any(String), requiresOperator: true });
  const token = await login();
  expect(await ask({ message: 'Включи другую лампу' }, token)).toEqual({
    reply: expect.stringContaining('управление этим устройством через ассистента недоступно'),
  });
  expect(await ask({ message: 'Включи лампу' }, token)).toEqual({
    reply: expect.stringContaining('несколько устройств'),
  });

  const cancelled = proposalId(await ask({ message, history }, token));
  const cancellation = await decide(cancelled, 'cancel', token);
  expect(await cancellation.json()).toEqual({ outcome: 'cancelled' });
  expect((await decide(cancelled, 'confirm', token)).status).toBe(410);

  const confirmed = proposalId(await ask({ message, history }, token));
  expect(published).not.toHaveBeenCalled();
  const accepted = await decide(confirmed, 'confirm', token);
  expect(await accepted.json()).toEqual({ outcome: 'accepted' });
  expect(published).toHaveBeenCalledTimes(1);
  expect(published).toHaveBeenCalledWith(`${lampTopic}/set`, '{"state":"ON"}', { qos: 0, retain: false });
  expect((await decide(confirmed, 'confirm', token)).status).toBe(410);
  expect(providerFetch).toHaveBeenCalledTimes(5);
  const request = providerFetch.mock.lastCall?.[1];
  expect(new Headers(request?.headers).get('Authorization')).toBe(`Bearer ${providerKey}`);
  expect(request?.body).not.toContain(token);
});

it('sends the Papsel persona and only an authenticated profile to OpenRouter', async () => {
  const text = 'Верно, Алексей. Но ты мог бы выбрать задачку посложнее.';
  const message = 'Дважды два — четыре';
  providerFetch.mockResolvedValueOnce(classification({ kind: 'chat', text: 'Верно. И это само по себе не подвиг.' }))
    .mockResolvedValueOnce(classification({ kind: 'chat', text }));
  await ask({ message });
  const token = await login();
  expect(await ask({ message }, token)).toEqual({ reply: text });
  const [anonymous, authenticated] = providerFetch.mock.calls;
  expect(anonymous?.[1]?.body).toContain('Papsel (Папсель)');
  expect(anonymous?.[1]?.body).toContain('Роме');
  expect(anonymous?.[1]?.body).not.toContain('Алексей');
  expect(authenticated?.[1]?.body).toContain('Алексей');
  expect(authenticated?.[1]?.body).not.toContain(token);
});

it('validates conversation history before any upstream request', async () => {
  const entry = { role: 'user', content: 'Привет' };
  for (const history of [
    null,
    [null],
    [{ ...entry, role: 'system' }],
    [{ ...entry, role: 'tool' }],
    [{ ...entry, content: 1 }],
    [{ ...entry, content: ' ' }],
    [{ ...entry, content: 'x'.repeat(501) }],
    [{ role: 'assistant', content: 'x'.repeat(2001) }],
    [{ ...entry, tool_calls: [] }],
    Array.from({ length: 11 }, () => entry),
  ]) {
    expect((await post('messages', { message: 'Включи Люстру', history })).status).toBe(400);
  }
  expect(providerFetch).not.toHaveBeenCalled();
  expect(published).not.toHaveBeenCalled();

  const fullHistory = Array.from({ length: 5 }).flatMap(() => [
    { role: 'user', content: 'x'.repeat(500) },
    { role: 'assistant', content: 'x'.repeat(2000) },
  ]);
  providerFetch.mockResolvedValueOnce(classification({ kind: 'chat', text: 'Привет!' }));
  expect(await ask({ message: 'Привет', history: fullHistory })).toEqual({ reply: 'Привет!' });
});

it('rejects oversized, repeatedly invalid, and unsolicited tool output without publishing a command', async () => {
  const token = await login();
  const body = { message: 'Включи Люстру на кухне' };
  const validCommand = { kind: 'set-power', query: 'sim_lamp', value: 'ON' };
  const oversized = ' '.repeat(32 * 1024) + await classification(validCommand).text();
  providerFetch
    .mockResolvedValueOnce(new Response(oversized))
    .mockResolvedValueOnce(classification({ ...validCommand, value: 'TOGGLE' }))
    .mockResolvedValueOnce(classification({ ...validCommand, topic: lampTopic }))
    .mockResolvedValueOnce(classification(validCommand, {
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'publish', arguments: '{}' } }],
    }));

  for (let i = 0; i < 3; i++) expect((await post('messages', body, token)).status).toBe(502);
  expect(providerFetch).toHaveBeenCalledTimes(4);
  expect(published).not.toHaveBeenCalled();
});

it.each([429, 200])('returns a quota error without retrying (upstream HTTP %i)', async (status) => {
  const error = { code: 429, message: 'upstream quota details', metadata: { error_type: 'rate_limit_exceeded' } };
  providerFetch.mockResolvedValueOnce(Response.json({ error }, { status }));
  const quota = await post('messages', { message: 'Что почитать?' });
  expect(quota.status).toBe(429);
  expect(await quota.text()).not.toContain('upstream quota details');
  expect(providerFetch).toHaveBeenCalledTimes(1);
  expect(published).not.toHaveBeenCalled();
});

it('retries valid JSON with invalid intent fields and logs only diagnostic metadata', async () => {
  using warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  const message = 'Включи Люстру на кухне';
  const model = 'example/test-model:free';
  const command = { kind: 'set-power', query: 'sim_lamp', value: 'ON', text: null };
  const token = await login();
  providerFetch.mockResolvedValueOnce(Response.json({
    model,
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ ...command, text: 'upstream detail' }) } }],
  })).mockResolvedValueOnce(classification(command));

  const reply = await ask({ message }, token);
  expect(proposalId(reply)).toEqual(expect.any(String));
  expect(providerFetch).toHaveBeenCalledTimes(2);
  expect(providerFetch.mock.calls[1]?.[1]?.signal).toBe(providerFetch.mock.calls[0]?.[1]?.signal);
  expect(warn).toHaveBeenCalledWith({
    event: 'openrouter_completion_failed', attempt: 1, reason: 'invalid_schema', model, upstreamStatus: undefined, willRetry: true,
  });
  const logs = JSON.stringify(warn.mock.calls);
  for (const privateValue of [message, 'upstream detail', providerKey, token]) expect(logs).not.toContain(privateValue);
  expect(published).not.toHaveBeenCalled();
});

it.each(['response', 'choice'])('retries a temporary provider error embedded at the %s level', async (level) => {
  const error = { code: 502, message: 'upstream details', metadata: { error_type: 'provider_unavailable' } };
  const content = JSON.stringify({ kind: 'set-power', query: 'sim_lamp', value: 'ON', text: null });
  const failed = level === 'response' ? { error }
    : { choices: [{ finish_reason: 'stop', message: { content }, error }] };
  providerFetch.mockResolvedValueOnce(Response.json(failed))
    .mockResolvedValueOnce(classification({ kind: 'chat', text: 'Попробуй рассказы Чехова.' }));
  const token = await login();
  expect(await ask({ message: 'Что почитать?' }, token)).toEqual({ reply: 'Попробуй рассказы Чехова.' });
  expect(providerFetch).toHaveBeenCalledTimes(2);
  expect(published).not.toHaveBeenCalled();
});

it('does not retry a model refusal', async () => {
  providerFetch.mockResolvedValueOnce(Response.json({
    choices: [{ finish_reason: 'content_filter', message: { refusal: 'upstream details', content: null } }],
  }));
  const response = await post('messages', { message: 'Что почитать?' });
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain('upstream details');
  expect(providerFetch).toHaveBeenCalledTimes(1);
  expect(published).not.toHaveBeenCalled();
});

it('recovers a conversational turn after a transient upstream failure under the original deadline', async () => {
  const body = { message: 'Что почитать?', history: [{ role: 'user', content: 'Привет' }, { role: 'assistant', content: 'Привет!' }] };
  const reply = 'Попробуйте рассказы Чехова.';
  providerFetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(classification({ kind: 'chat', text: reply }));
  expect(await ask(body)).toEqual({ reply });
  expect(providerFetch.mock.calls[1]?.[1]?.signal).toBe(providerFetch.mock.calls[0]?.[1]?.signal);

  providerFetch.mockRejectedValueOnce(new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect((await post('messages', body)).status).toBe(503);
  expect(providerFetch).toHaveBeenCalledTimes(4);
  expect(published).not.toHaveBeenCalled();
});

it('retries a truncated completion once under the same deadline without acting on partial output', async () => {
  const truncated = () => Response.json({ choices: [{ finish_reason: 'length', message: { content: '{"kind":"set-power"' } }] });
  providerFetch.mockResolvedValueOnce(truncated()).mockResolvedValueOnce(classification({ kind: 'chat', text: 'Привет!' }));
  const body = { message: 'Привет' };
  expect(await ask(body)).toEqual({ reply: 'Привет!' });
  const [initial, retry] = providerFetch.mock.calls;
  expect(retry?.[1]?.signal).toBe(initial?.[1]?.signal);
  providerFetch.mockResolvedValueOnce(truncated()).mockResolvedValueOnce(truncated());
  expect((await post('messages', body)).status).toBe(502);
  expect(providerFetch).toHaveBeenCalledTimes(4);
  expect(published).not.toHaveBeenCalled();
});

it.each([null, '', '{"kind":'])('retries unusable assistant text (%p) within the same turn', async (content) => {
  const incomplete = Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] });
  providerFetch.mockResolvedValueOnce(incomplete).mockResolvedValueOnce(classification({ kind: 'chat', text: 'Привет!' }));
  expect(await ask({ message: 'Привет' })).toEqual({ reply: 'Привет!' });
  expect(providerFetch).toHaveBeenCalledTimes(2);
  expect(published).not.toHaveBeenCalled();
});

it('bounds concurrent requests and frees capacity for the next message', async () => {
  const events = new EventEmitter();
  const bothStarted = once(events, 'both-started');
  const release = once(events, 'release');
  providerFetch.mockImplementation(async () => {
    if (providerFetch.mock.calls.length === 2) events.emit('both-started');
    await release;
    return classification({ kind: 'chat', text: 'Привет!' });
  });
  const body = { message: 'Привет' };
  const pending = [post('messages', body), post('messages', body)];
  try {
    await bothStarted;
    expect((await post('messages', body)).status).toBe(503);
    expect(providerFetch).toHaveBeenCalledTimes(2);
  } finally {
    events.emit('release');
    await Promise.all(pending);
  }
  expect(await ask(body)).toEqual({ reply: 'Привет!' });
});

it('aborts a timed-out provider request without blocking manual control', async () => {
  const token = await login();
  const timeout = new AbortController();
  using deadline = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
  providerFetch.mockImplementationOnce((_url, options) => {
    expect(options?.signal).toBe(timeout.signal);
    timeout.abort(new DOMException('Test timeout', 'TimeoutError'));
    return Promise.reject(timeout.signal.reason);
  });

  expect((await post('messages', { message: 'Включи Люстру' }, token)).status).toBe(504);
  expect(deadline).toHaveBeenCalledTimes(1);
  expect(published).not.toHaveBeenCalled();
  const manual = await localFetch(`${origin}/devices/${lampId}/commands`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ property: 'state', value: 'ON' }),
  });
  expect(manual.status).toBe(202);
  expect(published).toHaveBeenCalledWith(`${lampTopic}/set`, '{"state":"ON"}', { qos: 0, retain: false });
});

function classification(result: Record<string, unknown>, messageFields?: Record<string, unknown>): Response {
  const content = JSON.stringify({ query: null, value: null, text: null, ...result });
  return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content, ...messageFields } }] });
}

function report(topic: string, value: unknown): void {
  const payload = Buffer.from(JSON.stringify(value));
  broker.emit('message', topic, payload, { cmd: 'publish', topic, payload, qos: 0, dup: false, retain: false });
}

function light(id: string, name: string) {
  return {
    ieee_address: id, friendly_name: name, type: 'Router', supported: true,
    definition: {
      exposes: [{ type: 'light', features: [{ type: 'binary', property: 'state', value_on: 'ON', value_off: 'OFF', access: 3 }] }],
    },
  };
}

async function login(): Promise<string> {
  const response = await post('session', { token: operatorKey });
  expect(response.status).toBe(200);
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null || !('token' in body) || typeof body.token !== 'string') {
    throw new Error('Expected operator token');
  }
  return body.token;
}

function proposalId(body: unknown): string {
  if (typeof body !== 'object' || body === null || !('proposal' in body)) throw new Error('Expected proposal');
  const { proposal } = body;
  if (typeof proposal !== 'object' || proposal === null || !('id' in proposal) || typeof proposal.id !== 'string') {
    throw new Error('Expected proposal ID');
  }
  expect(proposal).toMatchObject({ device: '«Люстра» (Кухня)', value: 'ON' });
  return proposal.id;
}

async function ask(body: unknown, token?: string): Promise<unknown> {
  const response = await post('messages', body, token);
  expect(response.status).toBe(200);
  return response.json();
}

function decide(id: string, decision: 'cancel' | 'confirm', token: string): Promise<Response> {
  return post(`confirmations/${id}`, { decision }, token);
}

function post(path: string, body: unknown, token?: string): Promise<Response> {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return localFetch(`${origin}/api/assistant/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}
