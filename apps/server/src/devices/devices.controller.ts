import type { ServerResponse } from 'node:http';
import { BadRequestException, Body, Controller, Get, Header, HttpCode, HttpStatus, Param, Post, Res, type PipeTransform } from '@nestjs/common';
import { isDeviceId, isSwitchState, type CommandReceipt, type DeviceView, type SetDeviceCommand } from './device';
import { DevicesService } from './devices.service';

class DeviceIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!isDeviceId(value)) throw new BadRequestException('Invalid device IEEE address');
    return value.toLowerCase();
  }
}

class SetDeviceCommandPipe implements PipeTransform<unknown, SetDeviceCommand> {
  transform(value: unknown): SetDeviceCommand {
    if (typeof value !== 'object' || value === null || Array.isArray(value)
        || !('property' in value) || value.property !== 'state'
        || !('value' in value) || !isSwitchState(value.value) || Object.keys(value).length !== 2) {
      throw new BadRequestException('Expected property state and value ON or OFF');
    }
    return { property: value.property, value: value.value };
  }
}

@Controller('devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Res({ passthrough: true }) response: ServerResponse): DeviceView[] {
    const snapshot = this.devices.snapshot();
    response.setHeader('X-Devices-Revision', snapshot.revision);
    return snapshot.devices;
  }

  @Get(':id')
  get(@Param('id', DeviceIdPipe) id: string): DeviceView {
    return this.devices.get(id);
  }

  @Post(':id/commands')
  @HttpCode(HttpStatus.ACCEPTED)
  command(@Param('id', DeviceIdPipe) id: string, @Body(SetDeviceCommandPipe) command: SetDeviceCommand): Promise<CommandReceipt> {
    return this.devices.command(id, command);
  }
}
