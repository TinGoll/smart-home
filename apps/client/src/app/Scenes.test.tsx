import type { DeviceView, Scene } from '@smart-home/shared';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { SWRConfig } from 'swr';
import { afterEach, expect, it, vi } from 'vitest';
import { watchDevices } from '@/shared/api/device-stream';
import { App } from './App';

vi.mock('@/shared/api/device-stream', () => ({ watchDevices: vi.fn() }));

const lamp: DeviceView = {
  id: '0x0200000000000001', friendlyName: 'sim_lamp', kind: 'light', model: null, availability: 'online',
  capabilities: [{ property: 'state', type: 'binary', reported: true, writable: true, values: ['ON', 'OFF'] }],
  reportedState: { state: 'OFF' }, pendingCommand: null,
};
const plug: DeviceView = {
  ...lamp, id: '0x0200000000000002', friendlyName: 'sim_plug', kind: 'switch', availability: 'offline',
};
const scene: Scene = {
  id: '12345678-1234-4234-8234-123456789abc', name: 'Вечер',
  actions: [{ deviceId: lamp.id, value: 'ON' }, { deviceId: plug.id, value: 'OFF' }],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(watchDevices).mockReset();
});

it('saves a scene and shows a separate outcome for each device', async () => {
  await import('@/pages/scenes');
  vi.mocked(watchDevices).mockImplementation((receive) => {
    receive({ status: 'live', devices: [lamp, plug] });
    return vi.fn();
  });
  const scenes: Scene[] = [];
  const requests = vi.fn<typeof fetch>(async (path, options) => {
    if (path === '/home-settings') {
      return Response.json({ rooms: [], devicePreferences: [], dashboard: { showOfflineDevices: true } });
    }
    if (path === '/api/scenes' && options?.method === 'POST') {
      expect(options.body).toBe(JSON.stringify({ name: scene.name, actions: scene.actions }));
      scenes.push(scene);
      return Response.json(scene, { status: 201 });
    }
    if (path === '/api/scenes/' + scene.id + '/run' && options?.method === 'POST') {
      return Response.json({
        sceneId: scene.id, sceneName: scene.name,
        results: [{ ...scene.actions[0], outcome: 'accepted' }, { ...scene.actions[1], outcome: 'unavailable' }],
      });
    }
    if (path === '/api/scenes') return Response.json(scenes);
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', requests);
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <MemoryRouter initialEntries={['/scenes']}><App /></MemoryRouter>
    </SWRConfig>,
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Новая сцена' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Название сцены' }), { target: { value: scene.name } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Устройство 1' }), { target: { value: lamp.id } });
  fireEvent.click(screen.getByRole('button', { name: 'Добавить действие' }));
  const second = within(screen.getByRole('combobox', { name: 'Устройство 2' }));
  expect(second.getByRole<HTMLOptionElement>('option', { name: 'sim_lamp' }).disabled).toBe(true);
  fireEvent.change(screen.getByRole('combobox', { name: 'Устройство 2' }), { target: { value: plug.id } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Действие 2' }), { target: { value: 'OFF' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить сцену' }));
  const card = within(await screen.findByRole('article', { name: scene.name }));
  const run = card.getByRole<HTMLButtonElement>('button', { name: 'Запустить' });
  await waitFor(() => expect(run.disabled).toBe(false));
  fireEvent.click(run);
  const result = within(await card.findByRole('region', { name: 'Результат сцены «Вечер»' }));
  expect(result.getByText('sim_lamp · Включить')).toBeTruthy();
  expect(result.getByText('Команда отправлена в MQTT')).toBeTruthy();
  expect(result.getByText('sim_plug · Выключить')).toBeTruthy();
  expect(result.getByText('Устройство или связь недоступны')).toBeTruthy();
});
