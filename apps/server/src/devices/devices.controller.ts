import type { ServerResponse } from 'node:http';
import { Controller, Get, Header, Param, Res } from '@nestjs/common';
import type { DeviceView } from './device';
import { DeviceIdPipe } from './device-id.pipe';
import { DevicesService } from './devices.service';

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
}
