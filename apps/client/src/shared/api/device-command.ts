import type { SetDeviceCommand } from '@smart-home/shared';

export async function sendDeviceCommand(id: string, command: SetDeviceCommand): Promise<void> {
  const response = await fetch(`/devices/${encodeURIComponent(id)}/commands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(5_000),
  });
  if (response.status !== 202) throw new Error('Device command was not accepted');
}
