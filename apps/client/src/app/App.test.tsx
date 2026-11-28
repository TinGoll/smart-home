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

it('answers from the desktop assistant panel and keeps the exchange when reopened', async () => {
  send.mockResolvedValueOnce(Response.json({ reply: '«Термометр» — 22,5 °C.' }));
  renderDashboard();
  const launcher = screen.getByRole('button', { name: 'Ассистент' });
  fireEvent.click(launcher);
  const panel = within(await screen.findByRole('complementary', { name: 'Ассистент' }, { timeout: 4_000 }));
  const submit = panel.getByRole<HTMLButtonElement>('button', { name: 'Отправить' });
  expect(submit.disabled).toBe(true);
  fireEvent.change(panel.getByRole('textbox', { name: 'Сообщение' }), { target: { value: '  Какая температура?  ' } });
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledWith('/api/assistant/messages', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ message: 'Какая температура?' }),
  }));
  expect(await panel.findByText('«Термометр» — 22,5 °C.')).toBeTruthy();
  expect(within(panel.getByRole('log')).getByText('Какая температура?')).toBeTruthy();

  fireEvent.click(panel.getByRole('button', { name: 'Закрыть' }));
  expect(screen.queryByRole('complementary', { name: 'Ассистент' })).toBeNull();
  expect(document.activeElement).toBe(launcher);
  fireEvent.click(launcher);
  expect(screen.getByText('«Термометр» — 22,5 °C.')).toBeTruthy();
});

it('restores the failed question and still lets the user control the lamp manually', async () => {
  send.mockResolvedValueOnce(new Response(null, { status: 503 }));
  renderDashboard();
  showDevices([lamp]);
  fireEvent.click(screen.getByRole('button', { name: 'Ассистент' }));
  const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Сообщение' }, { timeout: 4_000 });
  const submit = screen.getByRole('button', { name: 'Отправить' });
  fireEvent.change(input, { target: { value: 'Лампа включена?' } });
  fireEvent.click(submit);
  expect((await screen.findByRole('alert')).textContent).toContain('Ассистент сейчас недоступен');
  expect(input.value).toBe('Лампа включена?');

  send.mockResolvedValueOnce(new Response(null, { status: 202 }));
  await act(async () => { fireEvent.click(lampSwitch()); });
  expect(send).toHaveBeenLastCalledWith('/devices/0x0200000000000001/commands', expect.objectContaining({ method: 'POST' }));

  send.mockResolvedValueOnce(Response.json({ reply: '«Лампа» — питание выключено.' }));
  fireEvent.click(submit);
  expect(await screen.findByText('«Лампа» — питание выключено.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(within(screen.getByRole('log')).getAllByText('Лампа включена?')).toHaveLength(1);
});

it('opens a full-screen assistant dialog at the mobile breakpoint', async () => {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    media: query, matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  renderDashboard();
  fireEvent.click(screen.getByRole('button', { name: 'Ассистент' }));
  const dialog = await screen.findByRole('dialog', { name: 'Ассистент' }, { timeout: 4_000 });
  expect(within(dialog).getByRole('textbox', { name: 'Сообщение' })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Закрыть' }));
  expect(screen.queryByRole('dialog', { name: 'Ассистент' })).toBeNull();
});

it('requires login and an explicit confirmation before an assistant action is submitted', async () => {
  const sessionToken = 'ab'.repeat(32);
  const operatorKey = 'cd'.repeat(32);
  const proposal = {
    id: '12345678-1234-4234-8234-123456789abc', device: '«Люстра» (Кухня)', value: 'ON',
    expiresAt: '2030-01-01T10:00:00.000Z',
  };
  send.mockResolvedValueOnce(Response.json({ reply: 'Войдите как оператор.', requiresOperator: true }));
  renderDashboard();
  showDevices([lamp]);
  fireEvent.click(screen.getByRole('button', { name: 'Ассистент' }));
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

  send.mockResolvedValueOnce(Response.json({ reply: 'Подтвердите действие.', proposal }));
  fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
  const card = await screen.findByRole('region', { name: 'Подтверждение команды' });
  expect(within(card).getByText('Включить «Люстра» (Кухня)')).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(3);
  expect(new Headers(send.mock.calls[2]?.[1]?.headers).get('Authorization')).toBe(`Bearer ${sessionToken}`);
  expect(lampSwitch().checked).toBe(false);

  send.mockResolvedValueOnce(Response.json({ outcome: 'accepted' }));
  fireEvent.click(within(card).getByRole('button', { name: 'Подтвердить' }));
  expect(await screen.findByText('Команда отправлена. Состояние обновится после отчёта устройства.')).toBeTruthy();
  expect(send).toHaveBeenLastCalledWith(`/api/assistant/confirmations/${proposal.id}`, expect.objectContaining({
    method: 'POST', body: JSON.stringify({ decision: 'confirm' }),
  }));
  expect(new Headers(send.mock.calls[3]?.[1]?.headers).get('Authorization')).toBe(`Bearer ${sessionToken}`);
  expect(screen.queryByRole('region', { name: 'Подтверждение команды' })).toBeNull();
  expect(lampSwitch().checked).toBe(false);
});

function renderDashboard() {
  return render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);
}

function emit(state: DeviceStreamState): void {
  const receive = vi.mocked(watchDevices).mock.calls[0]?.[0];
  if (!receive) throw new Error('Device stream is not subscribed');
  act(() => receive(state));
}

function showDevices(devices: DeviceView[]): void {
  emit({ status: 'live', devices });
}

function lampSwitch(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>('switch', { name: 'Питание: sim_lamp' });
}
