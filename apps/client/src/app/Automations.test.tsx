import type { AutomationDraft, AutomationRule, DeviceView } from '@smart-home/shared';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { SWRConfig } from 'swr';
import { afterEach, expect, it, vi } from 'vitest';
import { watchDevices } from '@/shared/api/device-stream';
import { App } from './App';

vi.mock('@/shared/api/device-stream', () => ({ watchDevices: vi.fn() }));

const ruleId = '12345678-1234-4234-8234-123456789abc';
const lampId = '0x0200000000000001';
const sensorId = '0x0200000000000003';
const defaults = { model: null, availability: 'online', reportedState: {}, pendingCommand: null } as const;
const devices: DeviceView[] = [
  {
    ...defaults, id: lampId, friendlyName: 'sim_lamp', kind: 'light',
    capabilities: [{ property: 'state', type: 'binary', reported: true, writable: true, values: ['ON', 'OFF'] }],
  },
  {
    ...defaults, id: sensorId, friendlyName: 'sim_temperature', kind: 'sensor',
    capabilities: [{ property: 'temperature', type: 'numeric', reported: true, writable: false, unit: '°C' }],
  },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(watchDevices).mockReset();
});

it('creates a temperature rule, disables it and displays the dispatch outcome', async () => {
  await import('@/pages/automations');
  vi.mocked(watchDevices).mockImplementation((receive) => {
    receive({ status: 'live', devices });
    return vi.fn();
  });
  const draft: AutomationDraft = {
    name: 'Тёплый день', enabled: true,
    trigger: { kind: 'temperature', deviceId: sensorId, comparison: 'above', threshold: 24 },
    action: { deviceId: lampId, value: 'ON' },
  };
  const rules: AutomationRule[] = [];
  const requests = vi.fn<typeof fetch>(async (path, options) => {
    if (path === '/home-settings') {
      return Response.json({ rooms: [], devicePreferences: [], dashboard: { showOfflineDevices: true } });
    }
    if (path === '/api/automations' && options?.method === 'POST') {
      expect(options.body).toBe(JSON.stringify(draft));
      const rule = { ...draft, id: ruleId };
      rules.push(rule);
      return Response.json(rule, { status: 201 });
    }
    if (path === '/api/automations/' + ruleId + '/enabled' && options?.method === 'PUT') {
      expect(options.body).toBe('{"enabled":false}');
      rules.splice(0, 1, { ...draft, id: ruleId, enabled: false });
      return new Response(null, { status: 204 });
    }
    if (path === '/api/automations') {
      return Response.json({
        rules, timeZone: 'Europe/Moscow',
        runs: rules.length ? [{
          id: 1, ruleId, ruleName: draft.name, occurredAt: '2026-11-28T11:00:00.000Z', outcome: 'accepted',
        }] : [],
      });
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', requests);
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <MemoryRouter initialEntries={['/automations']}><App /></MemoryRouter>
    </SWRConfig>,
  );

  fireEvent.change(await screen.findByRole('textbox', { name: 'Название правила' }), { target: { value: draft.name } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Датчик' }), { target: { value: sensorId } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Устройство' }), { target: { value: lampId } });
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Порог, °C' }), { target: { value: '24' } });
  fireEvent.click(screen.getByRole('button', { name: 'Создать правило' }));
  await screen.findByRole('heading', { name: draft.name });
  const log = within(screen.getByRole('region', { name: 'Журнал' }));
  expect(log.getByText('Команда отправлена в MQTT')).toBeTruthy();
  const toggle = screen.getByRole<HTMLInputElement>('switch', { name: `Правило «${draft.name}»` });
  await waitFor(() => expect(toggle.disabled).toBe(false));
  expect(toggle.checked).toBe(true);
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.checked).toBe(false));
});
