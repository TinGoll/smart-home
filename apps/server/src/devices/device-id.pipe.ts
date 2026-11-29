import { BadRequestException, type PipeTransform } from '@nestjs/common';
import { isDeviceId } from './device';

export class DeviceIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!isDeviceId(value)) throw new BadRequestException('Invalid device IEEE address');
    return value.toLowerCase();
  }
}
