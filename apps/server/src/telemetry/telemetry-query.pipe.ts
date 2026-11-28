import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { HistoryRange } from '@smart-home/shared';
import { isDeviceId } from '../devices/device';

export interface TelemetryQuery {
  range: HistoryRange;
  deviceId?: string;
}

export class TelemetryQueryPipe implements PipeTransform<unknown, TelemetryQuery> {
  transform(value: unknown): TelemetryQuery {
    if (!isRecord(value)) throw new BadRequestException('Invalid telemetry query');
    const range = value.range ?? 'hour';
    if (range !== 'hour' && range !== 'day' && range !== 'week') {
      throw new BadRequestException('Expected range hour, day or week');
    }
    const { deviceId } = value;
    if (deviceId === undefined) return { range };
    if (typeof deviceId !== 'string' || !isDeviceId(deviceId)) throw new BadRequestException('Invalid device IEEE address');
    return { range, deviceId: deviceId.toLowerCase() };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
