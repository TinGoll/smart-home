import type { DeviceView } from '@smart-home/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { watchDevices, type DeviceStreamState } from '@/shared/api/device-stream';
import { useHomeSettings } from '@/shared/api/home-settings';
import { App } from './App';

vi.mock('@/shared/api/device-stream', () => ({ watchDevices: vi.fn() }));
vi.mock(import('@/shared/api/home-settings'), async (original) => ({ ...await original(), useHomeSettings: vi.fn() }));

const lamp: DeviceView = {
  id: '0x0200000000000001', friendlyName: 'sim_lamp', kind: 'light', model: null,
  availability: 'online', reportedState: { state: 'OFF' }, pendingCommand: null,
  capabilities: [{ property: 'state', type: 'binary', reported: true, writable: true, values: ['ON', 'OFF'] }],
};
const plug: DeviceView = { ...lamp, id: '0x0200000000000002', friendlyName: 'sim_plug', kind: 'switch' };
const sensor: DeviceView = {
  id: '0x0200000000000003', friendlyName: 'sim_temperature', kind: 'sensor', model: null,
  availability: 'online', reportedState: { temperature: 22.5 }, pendingCommand: null,
  capabilities: [{ property: 'temperature', type: 'numeric', reported: true, writable: false, unit: '°C' }],
};

const stop = vi.fn();
const send = vi.fn<typeof fetch>();
const roomId = '12345678-1234-4234-8234-123456789abc';

beforeEach(() => {
  vi.mocked(watchDevices).mockReset().mockReturnValue(stop.mockReset());
  vi.mocked(useHomeSettings).mockReset().mockReturnValue({
    data: undefined, error: undefined, isLoading: false, isValidating: false, mutate: vi.fn(),
  });
  vi.stubGlobal('fetch', send.mockReset());
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('loads the dashboard at the root and renders the device catalog', () => {
  const { unmount } = renderDashboard();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Мой дом');
  expect(screen.getByRole('status').textContent).toBe('Подключение к устройствам…');
  expect(screen.getByRole('region', { name: 'Устройства' }).getAttribute('aria-busy')).toBe('true');

  showDevices([]);
  expect(screen.getByText('Устройства ещё не обнаружены.')).toBeTruthy();
  showDevices([lamp, plug, sensor]);
  expect(screen.getByText('Устройств в сети 3 из 3')).toBeTruthy();
  expect(screen.getByRole('article', { name: 'sim_plug' })).toBeTruthy();
  const sensorCard = within(screen.getByRole('article', { name: 'sim_temperature' }));
  expect(sensorCard.getByText('22,5 °C')).toBeTruthy();
  expect(sensorCard.queryByRole('switch')).toBeNull();
  expect(sensorCard.queryByRole('button')).toBeNull();
  unmount();
  expect(stop).toHaveBeenCalledOnce();
});

it('keeps reported power during submission, acceptance and device confirmation', async () => {
  let accept: (response: Response) => void = () => {};
  send.mockImplementationOnce(() => new Promise((resolve) => { accept = resolve; }));
  renderDashboard();
  showDevices([lamp]);
  const power = lampSwitch();
  const status = within(screen.getByRole('article', { name: 'sim_lamp' })).getByRole('status');
  expect(status.textContent).toBe('');

  fireEvent.click(power);
  expect(send).toHaveBeenCalledWith('/devices/0x0200000000000001/commands', expect.objectContaining({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ property: 'state', value: 'ON' }),
  }));
  expect(power.disabled).toBe(true);
  expect(power.checked).toBe(false);
  expect(status.textContent).toBe('Отправка команды…');

  await act(async () => { accept(new Response(null, { status: 202 })); });
  expect(status.textContent).toBe('Ожидаем обновления от сервера…');
  expect(power.disabled).toBe(true);
  expect(power.checked).toBe(false);

  const pending = { property: 'state', value: 'ON', expiresAt: '2026-01-01T00:00:10.000Z' } as const;
  showDevices([{ ...lamp, pendingCommand: pending }]);
  expect(status.textContent).toBe('Ожидание включения…');
  expect(power.disabled).toBe(true);
  expect(power.checked).toBe(false);
  expect(send).toHaveBeenCalledOnce();

  showDevices([{ ...lamp, reportedState: { state: 'ON' } }]);
  expect(status.textContent).toBe('');
  expect(power.checked).toBe(true);
  expect(power.disabled).toBe(false);
});

it('shows a failed command without changing the report and allows a retry', async () => {
  send.mockResolvedValueOnce(new Response(null, { status: 503 }));
  renderDashboard();
  showDevices([lamp]);
  const power = lampSwitch();

  await act(async () => { fireEvent.click(power); });
  expect(screen.getByRole('alert').textContent).toContain('Сервер не подтвердил приём команды');
  expect(power.checked).toBe(false);
  expect(power.disabled).toBe(false);

  send.mockResolvedValueOnce(new Response(null, { status: 202 }));
  await act(async () => { fireEvent.click(power); });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(power.checked).toBe(false);
  expect(send).toHaveBeenCalledTimes(2);
});

it('clears pending after an unconfirmed command and keeps the reported value', async () => {
  send.mockResolvedValueOnce(new Response(null, { status: 202 }));
  renderDashboard();
  showDevices([lamp]);
  const power = lampSwitch();

  const pending = { property: 'state', value: 'ON', expiresAt: '2026-01-01T00:00:10.000Z' } as const;
  await act(async () => {
    fireEvent.click(power);
    showDevices([{ ...lamp, pendingCommand: pending }]);
  });
  expect(screen.getByText('Ожидание включения…')).toBeTruthy();
  expect(power.disabled).toBe(true);

  showDevices([lamp]);
  expect(screen.queryByText('Ожидание включения…')).toBeNull();
  expect(power.checked).toBe(false);
  expect(power.disabled).toBe(false);
});

it('shows unavailable devices and preserves last readings through a reconnect', () => {
  renderDashboard();
  const offline: DeviceView = { ...lamp, availability: 'offline' };
  const unknown: DeviceView = { ...plug, availability: 'unknown', reportedState: {} };
  showDevices([offline, unknown, sensor]);
  expect(screen.getByText('Не в сети')).toBeTruthy();
  expect(screen.getByText('Доступность неизвестна')).toBeTruthy();
  expect(screen.getByText('Нет данных')).toBeTruthy();
  expect(lampSwitch().disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Включить' }).disabled).toBe(true);

  emit({ status: 'reconnecting', devices: [lamp, sensor] });
  expect(screen.getByRole('alert').textContent).toContain('Показаны последние полученные данные');
  expect(screen.getByText('22,5 °C')).toBeTruthy();
  expect(lampSwitch().disabled).toBe(true);
  expect(send).not.toHaveBeenCalled();

  showDevices([lamp, { ...sensor, reportedState: {} }]);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(lampSwitch().disabled).toBe(false);
  expect(screen.getByText('Нет данных')).toBeTruthy();
});

it('uses saved names and rooms and hides offline cards when configured', () => {
  vi.mocked(useHomeSettings).mockReturnValue({
    data: {
      rooms: [{ id: roomId, name: 'Кухня' }],
      devicePreferences: [{ deviceId: lamp.id, displayName: 'Люстра', roomId }],
      dashboard: { showOfflineDevices: false },
    },
    error: undefined, isLoading: false, isValidating: false, mutate: vi.fn(),
  });
  renderDashboard();
  showDevices([lamp, { ...plug, availability: 'offline' }]);
  const card = within(screen.getByRole('article', { name: 'Люстра' }));
  expect(card.getByText('Лампа · Кухня')).toBeTruthy();
  expect(card.getByRole('switch', { name: 'Питание: Люстра' })).toBeTruthy();
  expect(screen.queryByRole('article', { name: 'sim_plug' })).toBeNull();
  expect(screen.getByText('Устройств в сети 1 из 2')).toBeTruthy();
});

it('sends the previous exchange after reopening and clears it when leaving the dashboard', async () => {
  send.mockResolvedValueOnce(Response.json({ reply: '«Термометр» — 22,5 °C.' }));
  renderDashboard();
  const launcher = screen.getByRole('button', { name: 'Папсель' });
  fireEvent.click(launcher);
  const panel = within(await screen.findByRole('complementary', { name: 'Папсель' }, { timeout: 4_000 }));
  const submit = panel.getByRole<HTMLButtonElement>('button', { name: 'Отправить' });
  expect(submit.disabled).toBe(true);
  const input = panel.getByRole<HTMLInputElement>('textbox', { name: 'Сообщение' });
  expect(input.maxLength).toBe(500);
  fireEvent.change(input, { target: { value: '  Какая температура?  ' } });
  fireEvent.click(submit);
  expect(panel.getByRole('status').textContent).toBe('Папсель печатает...');
  expect(send).toHaveBeenCalledWith('/api/assistant/messages', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ message: 'Какая температура?' }),
  }));
  expect(await panel.findByText('«Термометр» — 22,5 °C.')).toBeTruthy();
  expect(panel.queryByRole('status')).toBeNull();
  expect(within(panel.getByRole('log')).getByText('Какая температура?')).toBeTruthy();

  fireEvent.click(panel.getByRole('button', { name: 'Закрыть' }));
  expect(screen.queryByRole('complementary', { name: 'Папсель' })).toBeNull();
  expect(document.activeElement).toBe(launcher);
  fireEvent.click(launcher);
  expect(screen.getByText('«Термометр» — 22,5 °C.')).toBeTruthy();

  await askAssistant('А на кухне?', '«Термометр» (Кухня) — 22,5 °C.');
  expect(send).toHaveBeenLastCalledWith('/api/assistant/messages', expect.objectContaining({
    body: JSON.stringify({ message: 'А на кухне?', history: [
      { role: 'user', content: 'Какая температура?' },
      { role: 'assistant', content: '«Термометр» — 22,5 °C.' },
    ] }),
  }));

  fireEvent.click(screen.getByRole('link', { name: 'Комнаты' }));
  await screen.findByRole('heading', { name: 'Комнаты' });
  fireEvent.click(screen.getByRole('link', { name: 'Обзор' }));
  fireEvent.click(screen.getByRole('button', { name: 'Папсель' }));
  expect(screen.queryByText('«Термометр» — 22,5 °C.')).toBeNull();
  await askAssistant('Какая температура?', 'Температура 22,5 °C.');
  expect(send).toHaveBeenLastCalledWith('/api/assistant/messages', expect.objectContaining({
    body: JSON.stringify({ message: 'Какая температура?' }),
  }));
});

it('keeps up to twenty visible messages and sends only the last ten prior messages', async () => {
  renderDashboard();
  fireEvent.click(screen.getByRole('button', { name: 'Папсель' }));
  await screen.findByRole('log');
  const turns = Array.from({ length: 11 }, (_, index) => ({
    question: `Вопрос ${index + 1}?`,
    reply: index === 5 ? 'Длинный ответ '.repeat(150) + '.' : `Ответ ${index + 1}.`,
  }));
  for (const { question, reply } of turns) await askAssistant(question, reply);

  expect(send).toHaveBeenLastCalledWith('/api/assistant/messages', expect.objectContaining({
    body: JSON.stringify({ message: 'Вопрос 11?', history: turns.slice(5, 10).flatMap(({ question, reply }) => [
      { role: 'user', content: question },
      { role: 'assistant', content: reply.slice(0, 2_000) },
    ]) }),
  }));
  const log = within(screen.getByRole('log'));
  expect(log.getAllByText('Ты')).toHaveLength(10);
  expect(log.getAllByText('Папсель')).toHaveLength(10);
  expect(log.queryByText('Вопрос 1?')).toBeNull();
  expect(log.getByText('Вопрос 2?')).toBeTruthy();
});

it('keeps the failed question in the chat and still lets the user control the lamp manually', async () => {
  send.mockResolvedValueOnce(new Response(null, { status: 503 }));
  renderDashboard();
  showDevices([lamp]);
  fireEvent.click(screen.getByRole('button', { name: 'Папсель' }));
  const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Сообщение' }, { timeout: 4_000 });
  const submit = screen.getByRole('button', { name: 'Отправить' });
  fireEvent.change(input, { target: { value: 'Лампа включена?' } });
  fireEvent.click(submit);
  expect((await screen.findByRole('alert')).textContent).toContain('Облачный чат временно недоступен');
  expect(input.value).toBe('');
  expect(within(screen.getByRole('log')).getByText('Лампа включена?')).toBeTruthy();

  send.mockResolvedValueOnce(new Response(null, { status: 202 }));
  await act(async () => { fireEvent.click(lampSwitch()); });
  expect(send).toHaveBeenLastCalledWith('/devices/0x0200000000000001/commands', expect.objectContaining({ method: 'POST' }));

  send.mockResolvedValueOnce(Response.json({ reply: '«Лампа» — питание выключено.' }));
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(await screen.findByText('«Лампа» — питание выключено.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(within(screen.getByRole('log')).getAllByText('Лампа включена?')).toHaveLength(1);
});

it.each([
  ['rate limit', () => Promise.resolve(Response.json({ message: 'provider detail' }, { status: 429 })), 'Подожди немного'],
  ['invalid provider response', () => Promise.resolve(Response.json({ message: 'provider detail' }, { status: 502 })), 'Не удалось ответить. Попробуй ещё раз.'],
  ['unavailable provider', () => Promise.resolve(Response.json({ message: 'provider detail' }, { status: 503 })), 'Облачный чат временно недоступен'],
  ['server timeout', () => Promise.resolve(Response.json({ message: 'provider detail' }, { status: 504 })), 'не успел ответить'],
  ['client timeout', () => Promise.reject(new DOMException('provider detail', 'TimeoutError')), 'не успел ответить'],
])('retains the preceding exchange and offers a retry after %s', async (_label, fail, notice) => {
  renderDashboard();
  fireEvent.click(screen.getByRole('button', { name: 'Папсель' }));
  const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Сообщение' }, { timeout: 4_000 });
  await askAssistant('Какая температура?', 'Температура 22,5 °C.');

  send.mockImplementationOnce(fail);
  fireEvent.change(input, { target: { value: 'А на кухне?' } });
  const submit = screen.getByRole('button', { name: 'Отправить' });
  fireEvent.click(submit);
  const logElement = screen.getByRole('log');
  const log = within(logElement);
  const alert = await log.findByRole('alert');
  expect(alert.textContent).toContain(notice);
  expect(alert.textContent).not.toContain('provider detail');
  expect(input.value).toBe('');
  expect(log.getByText('Какая температура?')).toBeTruthy();
  expect(log.getAllByText('А на кухне?')).toHaveLength(1);

  fireEvent.change(input, { target: { value: 'А в холле?' } });
  send.mockResolvedValueOnce(Response.json({ reply: 'На кухне 22,5 °C.' }));
  fireEvent.click(log.getByRole('button', { name: 'Повторить' }));
  expect(document.activeElement).toBe(logElement);
  expect(log.getByRole('status').textContent).toBe('Папсель печатает...');
  expect(log.queryByRole('button', { name: 'Повторить' })).toBeNull();
  expect(await screen.findByText('На кухне 22,5 °C.')).toBeTruthy();
  expect(send.mock.calls[2]?.[1]?.body).toBe(send.mock.calls[1]?.[1]?.body);
  expect(send).toHaveBeenLastCalledWith('/api/assistant/messages', expect.objectContaining({
    body: JSON.stringify({ message: 'А на кухне?', history: [
      { role: 'user', content: 'Какая температура?' },
      { role: 'assistant', content: 'Температура 22,5 °C.' },
    ] }),
  }));
  expect(log.queryByRole('alert')).toBeNull();
  expect(log.getAllByText('А на кухне?')).toHaveLength(1);
  expect(input.value).toBe('А в холле?');
});

it('keeps a twice-failed question visible and leaves it out of later conversation history', async () => {
  renderDashboard();
  fireEvent.click(screen.getByRole('button', { name: 'Папсель' }));
  const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Сообщение' }, { timeout: 4_000 });
  const log = within(screen.getByRole('log'));
  const unavailable = () => new Response(null, { status: 502 });
  send.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(unavailable());

  fireEvent.change(input, { target: { value: 'А на кухне?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
  fireEvent.click(await log.findByRole('button', { name: 'Повторить' }));
  expect(await log.findByRole('alert')).toBeTruthy();
  expect(log.getAllByText('А на кухне?')).toHaveLength(1);
  expect(send).toHaveBeenCalledTimes(2);

  await askAssistant('Какая температура?', 'Температура 22,5 °C.');
  expect(send).toHaveBeenLastCalledWith('/api/assistant/messages', expect.objectContaining({
    body: JSON.stringify({ message: 'Какая температура?' }),
  }));
  expect(log.getByText('А на кухне?')).toBeTruthy();
  expect(log.queryByRole('button', { name: 'Повторить' })).toBeNull();
});

it('shows local memory turns and keeps them out of subsequent web chat requests', async () => {
  const token = 'ab'.repeat(32);
  sessionStorage.setItem('smart-home.operator-session', JSON.stringify({ token, expiresAt: '2030-01-01T10:15:00.000Z' }));
  renderDashboard();
  fireEvent.click(screen.getByRole('button', { name: 'Папсель' }));
  const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Сообщение' }, { timeout: 4_000 });
  const question = 'Что ты обо мне помнишь?';
  const memoryReply = 'Память Папселя.\n№1 — Мягкий свет\n№2 — Чай без сахара';
  await askAssistant('Предложи занятие', 'Можно почитать.');

  send.mockResolvedValueOnce(Response.json({ reply: memoryReply, excludeFromHistory: true }));
  fireEvent.change(input, { target: { value: question } });
  fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
  const log = within(screen.getByRole('log'));
  expect(await log.findByText((_text, element) => element?.textContent === memoryReply)).toBeTruthy();
  expect(log.getByText(question)).toBeTruthy();

  await askAssistant('А что ещё?', 'Можно порисовать.');
  expect(send).toHaveBeenLastCalledWith('/api/assistant/messages', expect.objectContaining({
    body: JSON.stringify({ message: 'А что ещё?', history: [
      { role: 'user', content: 'Предложи занятие' },
      { role: 'assistant', content: 'Можно почитать.' },
    ] }),
  }));
  expect(new Headers(send.mock.lastCall?.[1]?.headers).get('Authorization')).toBe(`Bearer ${token}`);

  send.mockResolvedValueOnce(new Response(null, { status: 204 }));
  fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
  expect(await log.findByText('Сессия оператора завершена.')).toBeTruthy();
  expect(log.queryByText((_text, element) => element?.textContent === memoryReply)).toBeNull();
  expect(log.queryByText(question)).toBeNull();
  expect(log.getByText('Можно почитать.')).toBeTruthy();
});

it('keeps cloud preferences and dependent turns within the current operator session', async () => {
  const token = 'ab'.repeat(32);
  sessionStorage.setItem('smart-home.operator-session', JSON.stringify({ token, expiresAt: '2030-01-01T10:15:00.000Z' }));
  renderDashboard();
  fireEvent.click(screen.getByRole('button', { name: 'Папсель' }));
  const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Сообщение' }, { timeout: 4_000 });
  const log = within(screen.getByRole('log'));
  const privateReply = 'Ты любишь мягкий свет.';
  const dependentReply = 'Он подходит для отдыха.';
  await askAssistant('Предложи занятие', 'Можно почитать.');
  await askAssistant('Какой свет выбрать?', privateReply, true);
  await askAssistant('Почему такой?', dependentReply);
  expect(send.mock.lastCall?.[1]?.body).toEqual(JSON.stringify({ message: 'Почему такой?', history: [
    { role: 'user', content: 'Предложи занятие' }, { role: 'assistant', content: 'Можно почитать.' },
    { role: 'user', content: 'Какой свет выбрать?' }, { role: 'assistant', content: privateReply },
  ] }));

  send.mockResolvedValueOnce(new Response(null, { status: 502 }));
  fireEvent.change(input, { target: { value: 'А где такой свет?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
  expect(await log.findByRole('button', { name: 'Повторить' })).toBeTruthy();
  expect(send.mock.lastCall?.[1]?.body).toContain(dependentReply);

  send.mockResolvedValueOnce(new Response(null, { status: 204 }));
  fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
  expect(await log.findByText('Сессия оператора завершена.')).toBeTruthy();
  expect(log.queryByText(privateReply)).toBeNull();
  expect(log.queryByText(dependentReply)).toBeNull();
  expect(log.queryByRole('button', { name: 'Повторить' })).toBeNull();

  await askAssistant('О чём мы говорили?', 'О занятиях.');
  expect(new Headers(send.mock.lastCall?.[1]?.headers).has('Authorization')).toBe(false);
  expect(send.mock.lastCall?.[1]?.body).toEqual(JSON.stringify({ message: 'О чём мы говорили?', history: [
    { role: 'user', content: 'Предложи занятие' }, { role: 'assistant', content: 'Можно почитать.' },
  ] }));
});

it('opens a full-screen assistant dialog at the mobile breakpoint', async () => {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    media: query, matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  renderDashboard();
  fireEvent.click(screen.getByRole('button', { name: 'Папсель' }));
  const dialog = await screen.findByRole('dialog', { name: 'Папсель' }, { timeout: 4_000 });
  expect(within(dialog).getByRole('textbox', { name: 'Сообщение' })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Закрыть' }));
  expect(screen.queryByRole('dialog', { name: 'Папсель' })).toBeNull();
});

it('requires login and an explicit confirmation before an assistant action is submitted', async () => {
  const timeouts = vi.spyOn(AbortSignal, 'timeout');
  const sessionToken = 'ab'.repeat(32);
  const operatorKey = 'cd'.repeat(32);
  const proposal = {
    id: '12345678-1234-4234-8234-123456789abc', device: '«Люстра» (Кухня)', value: 'ON',
    expiresAt: '2030-01-01T10:00:00.000Z',
  };
  send.mockResolvedValueOnce(Response.json({ reply: 'Войди как оператор.', requiresOperator: true }));
  renderDashboard();
  showDevices([lamp]);
  fireEvent.click(screen.getByRole('button', { name: 'Папсель' }));
  const initialInput = await screen.findByRole('textbox', { name: 'Сообщение' }, { timeout: 4_000 });
  fireEvent.change(initialInput, { target: { value: 'Включи лампу' } });
  fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
  const keyField = await screen.findByLabelText('Ключ оператора');
  expect(send).toHaveBeenCalledTimes(1);
  expect(lampSwitch().checked).toBe(false);

  send.mockResolvedValueOnce(Response.json({ token: sessionToken, expiresAt: '2030-01-01T10:15:00.000Z' }));
  fireEvent.change(keyField, { target: { value: operatorKey } });
  fireEvent.click(screen.getByRole('button', { name: 'Войти' }));
  const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Сообщение' });
  expect(input.value).toBe('Включи лампу');
  expect(send).toHaveBeenLastCalledWith('/api/assistant/session', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ token: operatorKey }),
  }));

  send.mockResolvedValueOnce(Response.json({ reply: 'Включить «Люстра» (Кухня)? Подтверди, Алексей.', proposal }));
  fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
  const card = await screen.findByRole('region', { name: 'Подтверждение команды' });
  expect(within(card).getByText('Включить «Люстра» (Кухня)')).toBeTruthy();
  expect(within(screen.getByRole('log')).getByText('Включить «Люстра» (Кухня)? Подтверди, Алексей.')).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(3);
  expect(new Headers(send.mock.calls[2]?.[1]?.headers).get('Authorization')).toBe(`Bearer ${sessionToken}`);
  expect(send.mock.calls[2]?.[1]?.body).toBe(JSON.stringify({ message: 'Включи лампу' }));
  expect(lampSwitch().checked).toBe(false);

  send.mockResolvedValueOnce(Response.json({ outcome: 'cancelled' }));
  fireEvent.click(within(card).getByRole('button', { name: 'Отменить' }));
  expect(await screen.findByText('Действие отменено.')).toBeTruthy();
  expect(send).toHaveBeenLastCalledWith(`/api/assistant/confirmations/${proposal.id}`, expect.objectContaining({
    method: 'POST', body: JSON.stringify({ decision: 'cancel' }),
  }));
  expect(new Headers(send.mock.calls[3]?.[1]?.headers).get('Authorization')).toBe(`Bearer ${sessionToken}`);
  expect(screen.queryByRole('region', { name: 'Подтверждение команды' })).toBeNull();
  expect(lampSwitch().checked).toBe(false);

  await askAssistant('А она сейчас включена?', '«Люстра» (Кухня) — питание выключено.');
  expect(send).toHaveBeenLastCalledWith('/api/assistant/messages', expect.objectContaining({
    body: JSON.stringify({ message: 'А она сейчас включена?', history: [
      { role: 'user', content: 'Включи лампу' },
      { role: 'assistant', content: 'Включить «Люстра» (Кухня)? Подтверди, Алексей.' },
      { role: 'assistant', content: 'Действие отменено.' },
    ] }),
  }));

  const nextProposal = { ...proposal, id: '22345678-1234-4234-8234-123456789abc' };
  send.mockResolvedValueOnce(Response.json({ reply: 'Включить «Люстра» (Кухня)? Подтверди, Алексей.', proposal: nextProposal }));
  fireEvent.change(input, { target: { value: 'Включи люстру' } });
  fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
  const currentCard = await screen.findByRole('region', { name: 'Подтверждение команды' });
  expect(send).toHaveBeenCalledTimes(6);

  send.mockResolvedValueOnce(Response.json({ outcome: 'accepted' }));
  fireEvent.click(within(currentCard).getByRole('button', { name: 'Подтвердить' }));
  expect(await screen.findByText('Команда отправлена. Состояние обновится после отчёта устройства.')).toBeTruthy();
  expect(send).toHaveBeenLastCalledWith(`/api/assistant/confirmations/${nextProposal.id}`, expect.objectContaining({
    method: 'POST', body: JSON.stringify({ decision: 'confirm' }),
  }));
  expect(new Headers(send.mock.calls[6]?.[1]?.headers).get('Authorization')).toBe(`Bearer ${sessionToken}`);
  expect(screen.queryByRole('region', { name: 'Подтверждение команды' })).toBeNull();
  expect(lampSwitch().checked).toBe(false);
  expect(timeouts.mock.calls).toEqual([[35_000], [5_000], [35_000], [5_000], [35_000], [35_000], [5_000]]);
});

it('manages the Telegram link from the assistant with the current operator session', async () => {
  const sessionToken = 'ab'.repeat(32);
  const operatorKey = 'cd'.repeat(32);
  const code = 'ef'.repeat(16);
  const expiresAt = '2030-01-01T10:15:00.000Z';
  renderDashboard();
  fireEvent.click(screen.getByRole('button', { name: 'Папсель' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Telegram' }));
  expect(send).not.toHaveBeenCalled();

  send.mockResolvedValueOnce(Response.json({ token: sessionToken, expiresAt }));
  send.mockResolvedValueOnce(Response.json({ enabled: true, linked: false }));
  fireEvent.change(screen.getByLabelText('Ключ оператора'), { target: { value: operatorKey } });
  fireEvent.click(screen.getByRole('button', { name: 'Войти' }));
  const issue = await screen.findByRole('button', { name: 'Получить код' });
  expect(screen.getByText('Привязанный аккаунт получает доступ к общей памяти оператора.')).toBeTruthy();
  expect(send).toHaveBeenLastCalledWith('/api/assistant/telegram', expect.objectContaining({ method: 'GET' }));

  send.mockResolvedValueOnce(Response.json({ code, expiresAt }));
  fireEvent.click(issue);
  expect(await screen.findByText('/link ' + code)).toBeTruthy();
  expect(send).toHaveBeenLastCalledWith('/api/assistant/telegram/code', expect.objectContaining({ method: 'POST' }));

  send.mockResolvedValueOnce(Response.json({ enabled: true, linked: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Обновить статус' }));
  const revoke = await screen.findByRole('button', { name: 'Отозвать привязку' });
  expect(screen.queryByText('/link ' + code)).toBeNull();

  send.mockResolvedValueOnce(new Response(null, { status: 204 }));
  fireEvent.click(revoke);
  expect(await screen.findByRole('button', { name: 'Получить код' })).toBeTruthy();
  expect(send).toHaveBeenLastCalledWith('/api/assistant/telegram', expect.objectContaining({ method: 'DELETE' }));
  for (const [, init] of send.mock.calls.slice(1)) {
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${sessionToken}`);
  }

  let rejected: ((response: Response) => void) | undefined;
  send.mockImplementationOnce(() => new Promise((resolve) => { rejected = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: 'Обновить статус' }));
  fireEvent.click(screen.getByRole('button', { name: 'К чату' }));
  await act(async () => rejected?.(new Response(null, { status: 401 })));
  expect(screen.getByRole('button', { name: 'Выйти' })).toBeTruthy();
  expect(screen.queryByLabelText('Ключ оператора')).toBeNull();
});

it('opens a device link from the overview and uses its IEEE address after a rename', async () => {
  const { unmount } = renderDashboard();
  showDevices([lamp, plug]);
  const lampLink = within(screen.getByRole('article', { name: 'sim_lamp' }))
    .getByRole('link', { name: 'Страница устройства' });
  expect(lampLink.getAttribute('href')).toBe(`/quick-control/${lamp.id}`);
  const plugLink = within(screen.getByRole('article', { name: 'sim_plug' }))
    .getByRole('link', { name: 'Страница устройства' });
  expect(plugLink.getAttribute('href')).toBe(`/quick-control/${plug.id}`);

  fireEvent.click(lampLink);
  await screen.findByText('Подключение…');
  emit({ status: 'live', devices: [{ ...lamp, friendlyName: 'Люстра' }, plug] });
  expect(screen.getByRole('heading', { name: 'Люстра' })).toBeTruthy();
  expect(document.querySelector('link[rel="manifest"]')?.getAttribute('href'))
    .toBe(`/devices/${lamp.id}/manifest.webmanifest`);
  unmount();
  expect(document.querySelector('link[rel="manifest"]')).toBeNull();
});

it('keeps a shortcut on its device through login, reports, logout and session rejection', async () => {
  const path = `/quick-control/${plug.id}`;
  const token = 'ab'.repeat(32);
  const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
  const operator = Response.json({ token, expiresAt });
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
  await screen.findByText('Подключение…');
  showDevices([lamp, plug]);
  const power = screen.getByRole<HTMLButtonElement>('button', { name: 'Включить' });
  const commandFeedback = screen.getAllByRole('status').find((status) => status.textContent === '');
  expect(commandFeedback).toBeTruthy();
  expect(power.disabled).toBe(true);
  expect(document.querySelector('link[rel="manifest"]')?.getAttribute('href'))
    .toBe(`/devices/${plug.id}/manifest.webmanifest`);

  async function signIn() {
    send.mockResolvedValueOnce(operator.clone());
    fireEvent.change(screen.getByLabelText('Ключ оператора'), { target: { value: 'cd'.repeat(32) } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Войти' })); });
    expect(screen.getByRole('heading', { name: 'sim_plug' })).toBeTruthy();
    expect(screen.queryByLabelText('Ключ оператора')).toBeNull();
  }

  await signIn();
  expect(power.disabled).toBe(false);
  expect(send).toHaveBeenCalledOnce();
  showDevices([lamp, { ...plug, availability: 'offline' }]);
  expect(power.disabled).toBe(true);
  expect(screen.getByText('Не в сети')).toBeTruthy();
  showDevices([lamp, plug]);

  send.mockResolvedValueOnce(new Response(null, { status: 202 }));
  await act(async () => { fireEvent.click(power); });
  expect(new Headers(send.mock.calls[1]?.[1]?.headers).get('Authorization')).toBe(`Bearer ${token}`);
  expect(send.mock.calls[1]?.[0]).toBe(`/devices/${plug.id}/commands`);
  expect(screen.getByText('Выключено')).toBeTruthy();
  expect(power.disabled).toBe(true);
  const pending = { property: 'state', value: 'ON', expiresAt } as const;
  showDevices([lamp, { ...plug, pendingCommand: pending }]);
  expect(screen.getByText('Ожидание отчёта устройства…')).toBe(commandFeedback);
  showDevices([lamp, { ...plug, reportedState: { state: 'ON' } }]);
  expect(commandFeedback?.textContent).toBe('');
  expect(screen.getByText('Включено')).toBeTruthy();
  const off = screen.getByRole<HTMLButtonElement>('button', { name: 'Выключить' });
  expect(off.disabled).toBe(false);

  send.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await act(async () => { fireEvent.click(off); });
  expect(screen.getByText('Сессия завершилась. Войдите снова.')).toBeTruthy();
  expect(off.disabled).toBe(true);
  await signIn();
  expect(off.disabled).toBe(false);
  expect(send).toHaveBeenCalledTimes(4);

  vi.useFakeTimers();
  try {
    send.mockResolvedValueOnce(new Response(null, { status: 202 }));
    await act(async () => { fireEvent.click(off); });
    expect(off.disabled).toBe(true);
    act(() => vi.advanceTimersByTime(11_000));
    expect(screen.getByText('Устройство не подтвердило команду вовремя.')).toBeTruthy();
    expect(screen.getByText('Включено')).toBeTruthy();
    expect(off.disabled).toBe(false);
  } finally {
    vi.useRealTimers();
  }

  send.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Выйти' })); });
  expect(send).toHaveBeenLastCalledWith('/api/assistant/session', expect.objectContaining({ method: 'DELETE' }));
  expect(screen.getByLabelText('Ключ оператора')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'sim_plug' })).toBeTruthy();
  expect(off.disabled).toBe(true);
});

async function askAssistant(question: string, reply: string, usedSavedPreferences?: true): Promise<void> {
  send.mockResolvedValueOnce(Response.json({ reply, usedSavedPreferences }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Сообщение' }), { target: { value: question } });
  fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
  expect(await screen.findByText(reply)).toBeTruthy();
}

function renderDashboard() {
  return render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);
}

function emit(state: DeviceStreamState): void {
  const receive = vi.mocked(watchDevices).mock.calls.at(-1)?.[0];
  if (!receive) throw new Error('Device stream is not subscribed');
  act(() => receive(state));
}

function showDevices(devices: DeviceView[]): void {
  emit({ status: 'live', devices });
}

function lampSwitch(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>('switch', { name: 'Питание: sim_lamp' });
}
