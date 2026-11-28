import type { Scene } from '@smart-home/shared';
import { EntitySchema } from 'typeorm';

export const sceneEntity = new EntitySchema<Scene>({
  name: 'Scene',
  tableName: 'scenes',
  columns: {
    id: { type: String, primary: true },
    name: { type: String },
    actions: { type: 'simple-json' },
  },
});
