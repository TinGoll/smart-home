import type { IncomingMessage } from 'node:http';
import {
  BadRequestException, Body, Controller, ForbiddenException, Get, Header, HttpCode, HttpStatus,
  Injectable, Param, Post, UnauthorizedException, UseGuards, type CanActivate, type ExecutionContext, type PipeTransform,
} from '@nestjs/common';
import { AssistantControlService } from '../assistant/assistant-control.service';
import { isDeviceId, isSwitchState, type CommandReceipt, type SetDeviceCommand } from '../devices/device';
import { DeviceIdPipe } from '../devices/device-id.pipe';
import { DevicesService } from '../devices/devices.service';
import { HomeSettingsService } from '../home-settings/home-settings.service';
import { QuickControlOriginGuard } from '../http/local-origin';

@Injectable()
class DeviceCommandGuard implements CanActivate {
  constructor(private readonly operator: AssistantControlService) {}

  canActivate(context: ExecutionContext): boolean {
    const { headers, params } = context.switchToHttp().getRequest<IncomingMessage & { params: { id: string } }>();
    if (process.env.QUICK_CONTROL_ORIGIN === undefined && !headers.authorization
        && /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/u.test(headers.host ?? '')) return true;
    if (!this.operator.isOperator(headers.authorization)) throw new UnauthorizedException('Operator session required');
    if (isDeviceId(params.id) && !this.operator.allowsDevice(params.id.toLowerCase())) {
      throw new ForbiddenException('Device is outside the operator allowlist');
    }
    return true;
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
export class DeviceControlController {
  constructor(private readonly devices: DevicesService, private readonly settings: HomeSettingsService) {}

  @Post(':id/commands')
  @UseGuards(QuickControlOriginGuard, DeviceCommandGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  command(@Param('id', DeviceIdPipe) id: string, @Body(SetDeviceCommandPipe) command: SetDeviceCommand): Promise<CommandReceipt> {
    return this.devices.command(id, command);
  }

  @Get(':id/manifest.webmanifest')
  @Header('Content-Type', 'application/manifest+json')
  @Header('Cache-Control', 'no-store')
  async manifest(@Param('id', DeviceIdPipe) id: string) {
    const path = `/quick-control/${id}`;
    const device = this.devices.snapshot().devices.find((device) => device.id === id);
    const settings = await this.settings.read();
    const name = settings.devicePreferences.find((preference) => preference.deviceId === id)?.displayName
      ?? device?.friendlyName ?? `Устройство ${id.slice(-6)}`;
    return {
      id: path, start_url: path, scope: path,
      name, short_name: name, lang: 'ru', display: 'standalone',
      theme_color: '#101318', background_color: '#101318',
      icons: [192, 512].map((size) => ({
        src: `/icons/quick-control-${size}.png`, sizes: `${size}x${size}`, type: 'image/png',
      })),
    };
  }
}
