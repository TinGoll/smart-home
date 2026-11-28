import type { SwitchState } from '@smart-home/shared';

export type {
  CommandReceipt, DeviceAvailability, DeviceCapability, DeviceDefinition, DevicesSnapshot, DevicesUpdate,
  DeviceView, ReportedState, SetDeviceCommand, SwitchState,
} from '@smart-home/shared';

export function isSwitchState(value: unknown): value is SwitchState {
  return value === 'ON' || value === 'OFF';
}

export function isDeviceId(value: string): boolean {
  return /^0x[0-9a-f]{16}$/i.test(value);
}
