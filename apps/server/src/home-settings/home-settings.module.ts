import { Module } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { readSqlitePath } from '../config';
import { HomeSettingsController } from './home-settings.controller';
import { createHomeSettingsDataSource } from './home-settings.data-source';
import { HomeSettingsService } from './home-settings.service';

@Module({
  controllers: [HomeSettingsController],
  providers: [
    HomeSettingsService,
    { provide: DataSource, useFactory: () => createHomeSettingsDataSource(readSqlitePath(process.env.SQLITE_PATH)) },
  ],
})
export class HomeSettingsModule {}
