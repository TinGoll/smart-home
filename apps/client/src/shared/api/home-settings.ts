import type { DashboardPreferences, DevicePreferences, HomeSettings, Room } from '@smart-home/shared';
import useSWR from 'swr';

const endpoint = '/home-settings';
const roomId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const deviceId = /^0x[0-9a-f]{16}$/;

export class HomeSettingsError extends Error {
  constructor(readonly status: number) {
    super('Home settings request failed');
  }
}

export function useHomeSettings() {
  return useSWR<HomeSettings, Error>(endpoint, getHomeSettings, { errorRetryCount: 3, errorRetryInterval: 2_000 });
}

async function getHomeSettings(): Promise<HomeSettings> {
  const response = await fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new HomeSettingsError(response.status);
  const value: unknown = await response.json();
  if (!isRecord(value) || !Array.isArray(value.rooms) || !value.rooms.every(isRoom)
      || !Array.isArray(value.devicePreferences) || !value.devicePreferences.every(isDevicePreferences)
      || !isRecord(value.dashboard) || typeof value.dashboard.showOfflineDevices !== 'boolean') {
    throw new Error('Invalid home settings response');
  }
  return {
    rooms: value.rooms,
    devicePreferences: value.devicePreferences,
    dashboard: { showOfflineDevices: value.dashboard.showOfflineDevices },
  };
}

export function createRoom(name: string): Promise<void> {
  return writeSettings('POST', '/rooms', { name });
}

export function renameRoom(id: string, name: string): Promise<void> {
  return writeSettings('PUT', '/rooms/' + encodeURIComponent(id), { name });
}

export function deleteRoom(id: string): Promise<void> {
  return writeSettings('DELETE', '/rooms/' + encodeURIComponent(id));
}

export function saveDevicePreferences(id: string, preferences: DevicePreferences): Promise<void> {
  return writeSettings('PUT', '/devices/' + encodeURIComponent(id), preferences);
}

export function saveDashboardPreferences(preferences: DashboardPreferences): Promise<void> {
  return writeSettings('PUT', '/dashboard', preferences);
}

async function writeSettings(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: object): Promise<void> {
  const response = await fetch(endpoint + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new HomeSettingsError(response.status);
}

function isRoom(value: unknown): value is Room {
  return isRecord(value) && typeof value.id === 'string' && roomId.test(value.id) && typeof value.name === 'string';
}

function isDevicePreferences(value: unknown): value is DevicePreferences & { deviceId: string } {
  return isRecord(value) && typeof value.deviceId === 'string' && deviceId.test(value.deviceId)
    && (value.displayName === null || typeof value.displayName === 'string')
    && (value.roomId === null || (typeof value.roomId === 'string' && roomId.test(value.roomId)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
