import type { SetDeviceCommand } from '@smart-home/shared';

export class DeviceCommandError extends Error {
  constructor(readonly status: number) {
    super('Device command was not accepted');
  }
}

export async function sendDeviceCommand(id: string, command: SetDeviceCommand, token?: string): Promise<void> {
  const response = await fetch(`/devices/${encodeURIComponent(id)}/commands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(5_000),
  });
  if (response.status !== 202) throw new DeviceCommandError(response.status);
}
