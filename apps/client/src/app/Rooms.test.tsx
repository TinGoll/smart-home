import type { DeviceView, HomeSettings } from '@smart-home/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { SWRConfig } from 'swr';
import { afterEach, expect, it, vi } from 'vitest';
import { watchDevices } from '@/shared/api/device-stream';
import { App } from './App';

vi.mock('@/shared/api/device-stream', () => ({ watchDevices: vi.fn() }));

const room = { id: '12345678-1234-4234-8234-123456789abc', name: 'Кухня' };
const lamp: DeviceView = {
  id: '0x0200000000000001', friendlyName: 'sim_lamp', kind: 'light', model: null,
  availability: 'online', capabilities: [], reportedState: {}, pendingCommand: null,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(watchDevices).mockReset();
});

it('creates a room, saves device preferences and applies them on the dashboard', async () => {
  await import('@/pages/rooms');
  vi.mocked(watchDevices).mockImplementation((receive) => {
    receive({ status: 'live', devices: [lamp] });
    return vi.fn();
  });
  let settings: HomeSettings = { rooms: [], devicePreferences: [], dashboard: { showOfflineDevices: true } };
  const requests = vi.fn<typeof fetch>(async (path, options) => {
    if (path === '/home-settings') return Response.json(settings);
    if (path === '/home-settings/rooms' && options?.method === 'POST') {
      expect(options.body).toBe(JSON.stringify({ name: room.name }));
      settings = { ...settings, rooms: [room] };
      return Response.json(room, { status: 201 });
    }
    if (path === '/home-settings/devices/' + lamp.id && options?.method === 'PUT') {
      expect(options.body).toBe(JSON.stringify({ displayName: 'Люстра', roomId: room.id }));
      settings = { ...settings, devicePreferences: [{ deviceId: lamp.id, displayName: 'Люстра', roomId: room.id }] };
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', requests);
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <MemoryRouter initialEntries={['/rooms']}><App /></MemoryRouter>
    </SWRConfig>,
  );

  const name = await screen.findByRole('textbox', { name: 'Новая комната' });
  fireEvent.change(name, { target: { value: '  Кухня  ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Добавить комнату' }));
  await screen.findByDisplayValue('Кухня');
  const device = within(screen.getByRole('article', { name: 'sim_lamp' }));
  fireEvent.change(device.getByRole('textbox', { name: 'Имя на панели' }), { target: { value: 'Люстра' } });
  fireEvent.change(device.getByRole('combobox', { name: 'Комната' }), { target: { value: room.id } });
  const save = device.getByRole<HTMLButtonElement>('button', { name: 'Сохранить' });
  fireEvent.click(save);
  await waitFor(() => {
    expect(requests).toHaveBeenCalledWith('/home-settings/devices/' + lamp.id, expect.objectContaining({ method: 'PUT' }));
    expect(save.disabled).toBe(true);
    expect(screen.queryByText('Сохраняем изменения…')).toBeNull();
  });

  await act(async () => { fireEvent.click(screen.getByRole('link', { name: 'Обзор' })); });
  expect(await screen.findByRole('article', { name: 'Люстра' })).toBeTruthy();
  expect(screen.getByText('Лампа · Кухня')).toBeTruthy();
});
