import type { DeviceCapability, DeviceCommandOutcome, DeviceView, DevicesSnapshot, DevicesUpdate } from '@smart-home/shared';

const commandOutcomes = new Set<unknown>(['accepted', 'already-reported', 'unavailable', 'busy', 'invalid-device', 'failed']);

export function isDeviceCommandOutcome(value: unknown): value is DeviceCommandOutcome {
  return commandOutcomes.has(value);
}

export async function getDevicesSnapshot(signal: AbortSignal): Promise<DevicesSnapshot> {
  const response = await fetch('/devices', { signal, cache: 'no-store' });
  const header = response.headers.get('X-Devices-Revision');
  const revision = header !== null && /^\d+$/.test(header) ? Number(header) : NaN;
  if (!response.ok || !isRevision(revision)) throw new Error('Device snapshot unavailable');
  const devices: unknown = await response.json();
  if (!Array.isArray(devices) || !devices.every(isDevice)) throw new Error('Invalid device snapshot');
  return { revision, devices };
}

export function readDevicesUpdate(data: unknown): DevicesUpdate {
  if (typeof data !== 'string') throw new Error('Invalid device event');
  const event: unknown = JSON.parse(data);
  if (!isRecord(event) || event.type !== 'devices.changed' || !isRevision(event.revision)
      || !Array.isArray(event.upserts) || !event.upserts.every(isDevice)
      || !Array.isArray(event.removedIds) || !event.removedIds.every(isDeviceId)) {
    throw new Error('Invalid device event');
  }
  return { type: event.type, revision: event.revision, upserts: event.upserts, removedIds: event.removedIds };
}

function isDevice(value: unknown): value is DeviceView {
  if (!isRecord(value) || !isDeviceId(value.id) || typeof value.friendlyName !== 'string'
      || (value.model !== null && typeof value.model !== 'string')
      || (value.kind !== 'light' && value.kind !== 'switch' && value.kind !== 'sensor' && value.kind !== 'unknown')
      || (value.availability !== 'online' && value.availability !== 'offline' && value.availability !== 'unknown')
      || !Array.isArray(value.capabilities) || !value.capabilities.every(isCapability)) return false;
  const report = value.reportedState;
  if (!isRecord(report) || (report.state !== undefined && !isSwitchState(report.state))
      || (report.temperature !== undefined && !Number.isFinite(report.temperature))) return false;
  const pending = value.pendingCommand;
  return pending === null || (isRecord(pending) && pending.property === 'state' && isSwitchState(pending.value)
    && typeof pending.expiresAt === 'string' && Number.isFinite(Date.parse(pending.expiresAt)));
}

function isCapability(value: unknown): value is DeviceCapability {
  if (!isRecord(value)) return false;
  if (value.property === 'state') {
    return value.type === 'binary' && typeof value.reported === 'boolean' && typeof value.writable === 'boolean'
      && Array.isArray(value.values) && value.values.every(isSwitchState);
  }
  return value.property === 'temperature' && value.type === 'numeric' && value.unit === '°C'
    && value.reported === true && value.writable === false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isDeviceId(value: unknown): value is string {
  return typeof value === 'string' && /^0x[0-9a-f]{16}$/.test(value);
}

function isSwitchState(value: unknown): boolean {
  return value === 'ON' || value === 'OFF';
}
