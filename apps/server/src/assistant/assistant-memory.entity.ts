import { EntitySchema } from 'typeorm';

export interface AssistantMemory {
  id: number;
  ownerId: string;
  text: string;
  updatedAt: number;
}

export const assistantMemoryEntity = new EntitySchema<AssistantMemory>({
  name: 'AssistantMemory',
  tableName: 'assistant_memory',
  columns: {
    id: { type: Number, primary: true, generated: 'increment' },
    ownerId: { name: 'owner_id', type: String },
    text: { type: String },
    updatedAt: { name: 'updated_at', type: Number },
  },
  uniques: [{ columns: ['ownerId', 'text'] }],
});
