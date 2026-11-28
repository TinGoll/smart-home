import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { DevicePowerAction, SceneDraft } from '@smart-home/shared';
import { isDeviceId, isSwitchState } from '../devices/device';

export class SceneDraftPipe implements PipeTransform<unknown, SceneDraft> {
  transform(value: unknown): SceneDraft {
    if (!isRecord(value) || Object.keys(value).length !== 2
        || typeof value.name !== 'string' || /\p{Cc}/u.test(value.name)) {
      throw new BadRequestException('Expected a scene name and actions');
    }
    const name = value.name.trim().normalize('NFC');
    if (name.length < 1 || name.length > 60) throw new BadRequestException('Name must have 1 to 60 characters');
    if (!Array.isArray(value.actions) || value.actions.length < 1 || value.actions.length > 16) {
      throw new BadRequestException('Expected 1 to 16 scene actions');
    }
    const actions = value.actions.map(readAction);
    if (new Set(actions.map(({ deviceId }) => deviceId)).size !== actions.length) {
      throw new BadRequestException('Each device can have only one action in a scene');
    }
    return { name, actions };
  }
}

function readAction(value: unknown): DevicePowerAction {
  if (!isRecord(value) || Object.keys(value).length !== 2
      || typeof value.deviceId !== 'string' || !isDeviceId(value.deviceId) || !isSwitchState(value.value)) {
    throw new BadRequestException('Expected a device IEEE address and either ON or OFF');
  }
  return { deviceId: value.deviceId.toLowerCase(), value: value.value };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
