import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { AutomationDraft, AutomationTrigger } from '@smart-home/shared';
import { isDeviceId, isSwitchState } from '../devices/device';

export class AutomationDraftPipe implements PipeTransform<unknown, AutomationDraft> {
  transform(value: unknown): AutomationDraft {
    if (!isRecord(value) || Object.keys(value).length !== 4 || typeof value.enabled !== 'boolean'
        || typeof value.name !== 'string' || /\p{Cc}/u.test(value.name)) {
      throw new BadRequestException('Expected name, enabled, trigger and action');
    }
    const name = value.name.trim().normalize('NFC');
    if (name.length < 1 || name.length > 60) throw new BadRequestException('Name must have 1 to 60 characters');
    const action = value.action;
    if (!isRecord(action) || Object.keys(action).length !== 2 || !isSwitchState(action.value)) {
      throw new BadRequestException('Expected the device and either ON or OFF');
    }
    return {
      name,
      enabled: value.enabled,
      trigger: readTrigger(value.trigger),
      action: { deviceId: readDeviceId(action.deviceId), value: action.value },
    };
  }
}

export class AutomationEnabledPipe implements PipeTransform<unknown, boolean> {
  transform(value: unknown): boolean {
    if (!isRecord(value) || Object.keys(value).length !== 1 || typeof value.enabled !== 'boolean') {
      throw new BadRequestException('Expected a boolean enabled');
    }
    return value.enabled;
  }
}

function readTrigger(value: unknown): AutomationTrigger {
  if (isRecord(value) && value.kind === 'temperature' && Object.keys(value).length === 4
      && (value.comparison === 'above' || value.comparison === 'below')
      && typeof value.threshold === 'number' && Number.isFinite(value.threshold)) {
    return {
      kind: value.kind,
      deviceId: readDeviceId(value.deviceId),
      comparison: value.comparison,
      threshold: value.threshold,
    };
  }
  if (isRecord(value) && value.kind === 'daily' && Object.keys(value).length === 2
      && typeof value.time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.time)) {
    return { kind: value.kind, time: value.time };
  }
  throw new BadRequestException('Expected a temperature threshold or a daily time in HH:mm format');
}

function readDeviceId(value: unknown): string {
  if (typeof value !== 'string' || !isDeviceId(value)) throw new BadRequestException('Invalid device IEEE address');
  return value.toLowerCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
