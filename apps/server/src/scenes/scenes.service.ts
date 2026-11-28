import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Scene, SceneDraft, SceneRun } from '@smart-home/shared';
import { DataSource } from 'typeorm';
import { isSqliteError } from '../database/sqlite-error';
import { DevicesService } from '../devices/devices.service';
import { sceneEntity } from './scenes.entity';

@Injectable()
export class ScenesService {
  private running = false;

  constructor(private readonly database: DataSource, private readonly devices: DevicesService) {}

  async list(): Promise<Scene[]> {
    const scenes = await this.database.getRepository(sceneEntity).find();
    return scenes.sort((left, right) => left.name.localeCompare(right.name, 'ru') || left.id.localeCompare(right.id));
  }

  async create(draft: SceneDraft): Promise<Scene> {
    for (const action of draft.actions) this.devices.validatePowerAction(action);
    const scene = { id: randomUUID(), ...draft };
    try {
      await this.database.getRepository(sceneEntity).insert(scene);
    } catch (error) {
      if (isSqliteError(error, 'SQLITE_CONSTRAINT_TRIGGER')) throw new ConflictException('Scene limit reached');
      throw error;
    }
    return scene;
  }

  async update(id: string, draft: SceneDraft): Promise<void> {
    const previous = await this.find(id);
    const previousActions = new Map(previous.actions.map(({ deviceId, value }) => [deviceId, value]));
    for (const action of draft.actions) {
      if (previousActions.get(action.deviceId) !== action.value) this.devices.validatePowerAction(action);
    }
    const result = await this.database.getRepository(sceneEntity).update(id, draft);
    if (result.affected === 0) throw new NotFoundException('Scene not found');
  }

  async delete(id: string): Promise<void> {
    const result = await this.database.getRepository(sceneEntity).delete(id);
    if (result.affected === 0) throw new NotFoundException('Scene not found');
  }

  async run(id: string): Promise<SceneRun> {
    if (this.running) throw new ConflictException('A scene is already running');
    this.running = true;
    try {
      const scene = await this.find(id);
      const results = await Promise.all(scene.actions.map(async (action) => ({
        ...action, outcome: await this.devices.dispatchPowerAction(action),
      })));
      return { sceneId: scene.id, sceneName: scene.name, results };
    } finally {
      this.running = false;
    }
  }

  private async find(id: string): Promise<Scene> {
    const scene = await this.database.getRepository(sceneEntity).findOneBy({ id });
    if (!scene) throw new NotFoundException('Scene not found');
    return scene;
  }
}
