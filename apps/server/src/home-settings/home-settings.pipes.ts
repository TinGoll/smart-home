import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { DashboardPreferences, DevicePreferences } from '@smart-home/shared';
import { isDeviceId } from '../devices/device';

const roomIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class RoomIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    return readRoomId(value);
  }
}

export class DevicePreferencesIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!isDeviceId(value)) throw new BadRequestException('Invalid device IEEE address');
    return value.toLowerCase();
  }
}

export class RoomNamePipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    if (!isRecord(value) || Object.keys(value).length !== 1) throw new BadRequestException('Expected room name');
    return readName(value.name);
  }
}

export class DevicePreferencesPipe implements PipeTransform<unknown, DevicePreferences> {
  transform(value: unknown): DevicePreferences {
    if (!isRecord(value) || Object.keys(value).length !== 2) {
      throw new BadRequestException('Expected displayName and roomId');
    }
    return {
      displayName: value.displayName === null ? null : readName(value.displayName),
      roomId: value.roomId === null ? null : readRoomId(value.roomId),
    };
  }
}

export class DashboardPreferencesPipe implements PipeTransform<unknown, DashboardPreferences> {
  transform(value: unknown): DashboardPreferences {
    if (!isRecord(value) || Object.keys(value).length !== 1 || typeof value.showOfflineDevices !== 'boolean') {
      throw new BadRequestException('Expected a boolean showOfflineDevices');
    }
    return { showOfflineDevices: value.showOfflineDevices };
  }
}

function readRoomId(value: unknown): string {
  if (typeof value !== 'string' || !roomIdPattern.test(value)) throw new BadRequestException('Invalid room ID');
  return value.toLowerCase();
}

function readName(value: unknown): string {
  if (typeof value !== 'string' || /\p{Cc}/u.test(value)) {
    throw new BadRequestException('Expected a name without control characters');
  }
  const name = value.trim().normalize('NFC');
  if (name.length < 1 || name.length > 60) throw new BadRequestException('Name must have 1 to 60 characters');
  return name;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
