import { EntitySchema } from 'typeorm';

export interface TelegramLink {
  id: number;
  userId: string;
  chatId: string;
}

export const telegramLinkEntity = new EntitySchema<TelegramLink>({
  name: 'TelegramLink',
  tableName: 'telegram_link',
  columns: {
    id: { type: Number, primary: true },
    userId: { name: 'user_id', type: String },
    chatId: { name: 'chat_id', type: String },
  },
});
