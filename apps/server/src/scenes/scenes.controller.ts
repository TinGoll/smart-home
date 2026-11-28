import {
  Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, UseGuards,
} from '@nestjs/common';
import type { Scene, SceneDraft, SceneRun } from '@smart-home/shared';
import { LocalOriginGuard } from '../http/local-origin';
import { SceneDraftPipe } from './scenes.pipe';
import { ScenesService } from './scenes.service';

const sceneIdPipe = new ParseUUIDPipe({ version: '4' });

@Controller('api/scenes')
@UseGuards(LocalOriginGuard)
export class ScenesController {
  constructor(private readonly scenes: ScenesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(): Promise<Scene[]> {
    return this.scenes.list();
  }

  @Post()
  create(@Body(SceneDraftPipe) draft: SceneDraft): Promise<Scene> {
    return this.scenes.create(draft);
  }

  @Put(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  update(@Param('id', sceneIdPipe) id: string, @Body(SceneDraftPipe) draft: SceneDraft): Promise<void> {
    return this.scenes.update(id.toLowerCase(), draft);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(@Param('id', sceneIdPipe) id: string): Promise<void> {
    return this.scenes.delete(id.toLowerCase());
  }

  @Post(':id/run')
  @HttpCode(HttpStatus.OK)
  run(@Param('id', sceneIdPipe) id: string): Promise<SceneRun> {
    return this.scenes.run(id.toLowerCase());
  }
}
