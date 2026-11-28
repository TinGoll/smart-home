import type { MonitoringStatus, TemperatureHistory } from '@smart-home/shared';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { SWRConfig } from 'swr';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App';

const sensor = { id: '0x0200000000000001', friendlyName: 'sim_temperature' };
const to = Date.parse('2026-11-28T13:00:00Z');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows saved readings and independently reports unavailable components', async () => {
  await import('@/pages/history');
  const status: MonitoringStatus = {
    api: 'online', mqtt: 'online', zigbee: 'offline', sqlite: 'online', knownDevices: 3, onlineDevices: 0, checkedAt: to,
  };
  const history: TemperatureHistory = {
    sensors: [sensor], deviceId: sensor.id, intervalMs: 15_000,
    from: to - 3_600_000, to, points: [{ recordedAt: to - 10_000, celsius: 21.5 }],
  };
  const requests = vi.fn<typeof fetch>(async (url) => {
    if (url === '/api/monitoring') return Response.json(status);
    if (url === '/api/telemetry?range=hour') return Response.json(history);
    if (url === '/api/telemetry?range=week') return Response.json({ ...history, points: [] });
    if (url === '/home-settings') return Response.json({
      rooms: [], devicePreferences: [{ deviceId: sensor.id, displayName: 'Датчик кухни', roomId: null }],
      dashboard: { showOfflineDevices: true },
    });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', requests);
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <MemoryRouter initialEntries={['/history']}><App /></MemoryRouter>
    </SWRConfig>,
  );

  const readings = within(await screen.findByRole('table', { name: 'Последние показания температуры' }));
  expect(readings.getByText('21,5 °C')).toBeTruthy();
  expect(await screen.findByRole('option', { name: 'Датчик кухни' })).toBeTruthy();
  const monitoring = within(screen.getByRole('region', { name: 'Состояние компонентов' }));
  expect(monitoring.getByText('Zigbee2MQTT')).toBeTruthy();
  expect(monitoring.getByText('Недоступен')).toBeTruthy();
  expect(monitoring.getAllByText('Доступен')).toHaveLength(3);
  fireEvent.change(screen.getByRole('combobox', { name: 'Период' }), { target: { value: 'week' } });
  expect(await screen.findByText('За выбранный период показаний нет.')).toBeTruthy();
  expect(requests).toHaveBeenCalledWith('/api/telemetry?range=week', expect.objectContaining({ cache: 'no-store' }));
});
