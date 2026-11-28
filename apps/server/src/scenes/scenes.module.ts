import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { DevicesModule } from '../devices/devices.module';
import { ScenesController } from './scenes.controller';
import { ScenesService } from './scenes.service';

@Module({
  imports: [DatabaseModule, DevicesModule],
  controllers: [ScenesController],
  providers: [ScenesService],
})
export class ScenesModule {}
