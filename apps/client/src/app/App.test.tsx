import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { watchDevices } from '@/shared/api/device-stream';
import { App } from './App';

vi.mock('@/shared/api/device-stream', () => ({ watchDevices: vi.fn() }));

it('renders the home page at the root route', () => {
  const stop = vi.fn();
  vi.mocked(watchDevices).mockReturnValue(stop);
  const { unmount } = render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);

  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Smart Home');
  expect(screen.getByRole('status').textContent).toBe('Подключение к устройствам…');
  const receive = vi.mocked(watchDevices).mock.calls[0]?.[0];
  act(() => receive?.({ status: 'live', devices: [{
    id: '0x0200000000000001', friendlyName: 'lamp', kind: 'light', model: null,
    availability: 'online', capabilities: [], reportedState: {}, pendingCommand: null,
  }] }));
  expect(screen.getByRole('status').textContent).toBe('Устройств в сети 1 из 1');
  act(() => receive?.({ status: 'reconnecting', devices: [] }));
  expect(screen.getByRole('status').textContent).toBe('Восстановление соединения…');
  unmount();
  expect(stop).toHaveBeenCalledOnce();
});
