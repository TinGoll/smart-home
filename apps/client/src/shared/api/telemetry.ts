import type { HistoryRange, MonitoringStatus, TemperatureHistory, TemperaturePoint, TemperatureSensor } from '@smart-home/shared';
import useSWR from 'swr';
import { isDeviceId } from './device-payload';

export function useTemperatureHistory(range: HistoryRange, deviceId: string) {
  const query = new URLSearchParams({ range });
  if (deviceId) query.set('deviceId', deviceId);
  return useSWR<TemperatureHistory, Error>('/api/telemetry?' + query.toString(), async (url: string) => {
    const value = await fetchStatus(url);
    if (!isHistory(value)) throw new Error('Invalid temperature history');
    return value;
  }, { refreshInterval: 10_000, errorRetryCount: 3, keepPreviousData: true });
}

export function useMonitoringStatus() {
  return useSWR<MonitoringStatus | null>('/api/monitoring', async (url: string) => {
    try {
      const value = await fetchStatus(url);
      return isMonitoring(value) ? value : null;
    } catch {
      return null;
    }
  }, { refreshInterval: 5_000 });
}

async function fetchStatus(url: string): Promise<unknown> {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(4_000) });
  if (!response.ok) throw new Error('Monitoring request failed');
  return response.json();
}

function isHistory(value: unknown): value is TemperatureHistory {
  if (!isRecord(value) || !isTime(value.from) || !isTime(value.to) || value.from >= value.to
      || !isCount(value.intervalMs) || value.intervalMs <= 0
      || (value.deviceId !== null && !isDeviceId(value.deviceId))
      || !Array.isArray(value.sensors) || value.sensors.length > 512 || !value.sensors.every(isSensor)
      || !Array.isArray(value.points) || value.points.length > 400 || !value.points.every(isPoint)) return false;
  const { from, to } = value;
  return value.points.every(({ recordedAt }) => recordedAt >= from && recordedAt <= to);
}

function isSensor(value: unknown): value is TemperatureSensor {
  return isRecord(value) && isDeviceId(value.id) && typeof value.friendlyName === 'string';
}

function isPoint(value: unknown): value is TemperaturePoint {
  return isRecord(value) && isTime(value.recordedAt) && typeof value.celsius === 'number' && Number.isFinite(value.celsius);
}

function isMonitoring(value: unknown): value is MonitoringStatus {
  return isRecord(value) && value.api === 'online' && isConnection(value.mqtt) && isConnection(value.sqlite)
    && (isConnection(value.zigbee) || value.zigbee === 'unknown') && isCount(value.knownDevices)
    && isCount(value.onlineDevices) && value.onlineDevices <= value.knownDevices && isTime(value.checkedAt);
}

function isConnection(value: unknown): boolean {
  return value === 'online' || value === 'offline';
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
