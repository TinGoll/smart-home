import { Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { readSqlitePath } from '../config';
import { assistantMemoryEntity } from '../assistant/assistant-memory.entity';
import { CreateAssistantMemory1795824000006 } from '../assistant/migrations/1795824000006-create-assistant-memory';
import { automationEntity, automationRunEntity } from '../automations/automations.entities';
import { CreateAutomations1795824000002 } from '../automations/migrations/1795824000002-create-automations';
import { dashboardPreferencesEntity, devicePreferencesEntity, roomEntity } from '../home-settings/home-settings.entities';
import { CreateHomeSettings1795824000000 } from '../home-settings/migrations/1795824000000-create-home-settings';
import { PruneRoomAssignments1795824000001 } from '../home-settings/migrations/1795824000001-prune-room-assignments';
import { CreateScenes1795824000003 } from '../scenes/migrations/1795824000003-create-scenes';
import { sceneEntity } from '../scenes/scenes.entity';
import { CreateTemperatureSamples1795824000004 } from '../telemetry/migrations/1795824000004-create-temperature-samples';
import { temperatureSampleEntity } from '../telemetry/temperature-sample.entity';
import { CreateTelegramLink1795824000005 } from '../telegram/migrations/1795824000005-create-telegram-link';
import { telegramLinkEntity } from '../telegram/telegram-link.entity';

@Injectable()
class DatabaseShutdown implements OnApplicationShutdown {
  constructor(private readonly database: DataSource) {}

  async onApplicationShutdown(): Promise<void> {
    if (this.database.isInitialized) await this.database.destroy();
  }
}

@Module({
  providers: [
    DatabaseShutdown,
    {
      provide: DataSource,
      useFactory: () => new DataSource({
        type: 'better-sqlite3',
        database: readSqlitePath(process.env.SQLITE_PATH),
        enableWAL: true,
        timeout: 1_000,
        entities: [
          roomEntity, devicePreferencesEntity, dashboardPreferencesEntity, automationEntity, automationRunEntity, sceneEntity,
          temperatureSampleEntity, telegramLinkEntity, assistantMemoryEntity,
        ],
        migrations: [
          CreateHomeSettings1795824000000, PruneRoomAssignments1795824000001, CreateAutomations1795824000002,
          CreateScenes1795824000003,
          CreateTemperatureSamples1795824000004, CreateTelegramLink1795824000005, CreateAssistantMemory1795824000006,
        ],
        migrationsRun: true,
        synchronize: false,
      }).initialize(),
    },
  ],
  exports: [DataSource],
})
export class DatabaseModule {}
