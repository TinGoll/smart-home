export type SwitchState = 'ON' | 'OFF';
export type DeviceAvailability = 'online' | 'offline' | 'unknown';

export type DeviceCapability = {
  property: 'state';
  type: 'binary';
  reported: boolean;
  writable: boolean;
  values: readonly SwitchState[];
} | {
  property: 'temperature';
  type: 'numeric';
  reported: true;
  writable: false;
  unit: '°C';
};

export interface DeviceDefinition {
  id: string;
  friendlyName: string;
  kind: 'light' | 'switch' | 'sensor' | 'unknown';
  model: string | null;
  capabilities: readonly DeviceCapability[];
}

export interface ReportedState {
  state?: SwitchState;
  temperature?: number;
}

export interface SetDeviceCommand {
  property: 'state';
  value: SwitchState;
}

export interface DeviceView extends DeviceDefinition {
  availability: DeviceAvailability;
  reportedState: ReportedState;
  pendingCommand: (SetDeviceCommand & { expiresAt: string }) | null;
}

export interface CommandReceipt extends SetDeviceCommand {
  deviceId: string;
  status: 'accepted' | 'already-reported';
}

export function isSwitchState(value: unknown): value is SwitchState {
  return value === 'ON' || value === 'OFF';
}

export function isDeviceId(value: string): boolean {
  return /^0x[0-9a-f]{16}$/i.test(value);
}
