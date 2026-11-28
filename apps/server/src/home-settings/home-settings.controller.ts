import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import type { DashboardPreferences, DevicePreferences, HomeSettings, Room } from '@smart-home/shared';
import {
  DashboardPreferencesPipe, DevicePreferencesIdPipe, DevicePreferencesPipe, RoomIdPipe, RoomNamePipe,
} from './home-settings.pipes';
import { HomeSettingsService } from './home-settings.service';

@Controller('home-settings')
export class HomeSettingsController {
  constructor(private readonly settings: HomeSettingsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read(): Promise<HomeSettings> {
    return this.settings.read();
  }

  @Post('rooms')
  createRoom(@Body(RoomNamePipe) name: string): Promise<Room> {
    return this.settings.createRoom(name);
  }

  @Put('rooms/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  renameRoom(@Param('id', RoomIdPipe) id: string, @Body(RoomNamePipe) name: string): Promise<void> {
    return this.settings.renameRoom(id, name);
  }

  @Delete('rooms/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteRoom(@Param('id', RoomIdPipe) id: string): Promise<void> {
    return this.settings.deleteRoom(id);
  }

  @Put('devices/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  saveDevicePreferences(
    @Param('id', DevicePreferencesIdPipe) id: string,
    @Body(DevicePreferencesPipe) preferences: DevicePreferences,
  ): Promise<void> {
    return this.settings.saveDevicePreferences(id, preferences);
  }

  @Put('dashboard')
  @HttpCode(HttpStatus.NO_CONTENT)
  saveDashboardPreferences(@Body(DashboardPreferencesPipe) preferences: DashboardPreferences): Promise<void> {
    return this.settings.saveDashboardPreferences(preferences);
  }
}
