import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { HomeSettingsController } from './home-settings.controller';
import { HomeSettingsService } from './home-settings.service';

@Module({
  imports: [DatabaseModule],
  controllers: [HomeSettingsController],
  providers: [HomeSettingsService],
  exports: [HomeSettingsService],
})
export class HomeSettingsModule {}
