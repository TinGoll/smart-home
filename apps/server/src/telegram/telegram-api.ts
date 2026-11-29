import { Injectable, Logger } from '@nestjs/common';

export interface TelegramButton {
  text: string;
  callback_data: string;
}

export class TelegramApiError extends Error {
  constructor(readonly status?: number, readonly retryAfterMs = 0) {
    super('Telegram Bot API request failed');
  }
}

@Injectable()
export class TelegramApi {
  private readonly token: string | undefined;

  constructor() {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (token && /^\d{1,16}:[A-Za-z0-9_-]{20,128}$/u.test(token)) {
      this.token = token;
    } else if (token) {
      new Logger(TelegramApi.name).warn('Telegram disabled because its token format is invalid');
    }
  }

  get enabled(): boolean {
    return this.token !== undefined;
  }

  async getUpdates(offset: number | undefined, signal: AbortSignal): Promise<unknown[]> {
    const result = await this.request('getUpdates', {
      offset, timeout: 25, limit: 10, allowed_updates: ['message', 'callback_query'],
    }, signal, 30_000);
    if (!Array.isArray(result) || result.length > 10) throw new TelegramApiError();
    return result;
  }

  async sendMessage(chatId: string, text: string, signal: AbortSignal, buttons?: readonly TelegramButton[]): Promise<void> {
    await this.request('sendMessage', {
      chat_id: chatId, text, reply_markup: buttons ? { inline_keyboard: [buttons] } : undefined,
    }, signal);
  }

  async sendWaitingMessage(chatId: string, signal: AbortSignal): Promise<number> {
    const text = 'Папсель печатает...';
    const result = await this.request('sendMessage', {
      chat_id: chatId, text, entities: [{ type: 'bold', offset: 0, length: text.length }],
    }, signal, 3_000);
    if (!isRecord(result) || typeof result.message_id !== 'number'
        || !Number.isSafeInteger(result.message_id) || result.message_id <= 0) throw new TelegramApiError();
    return result.message_id;
  }

  async editMessage(
    chatId: string, messageId: number, text: string, signal: AbortSignal, buttons?: readonly TelegramButton[],
  ): Promise<void> {
    await this.request('editMessageText', {
      chat_id: chatId, message_id: messageId, text, reply_markup: buttons ? { inline_keyboard: [buttons] } : undefined,
    }, signal);
  }

  async deleteMessage(chatId: string, messageId: number, signal: AbortSignal): Promise<void> {
    await this.request('deleteMessage', { chat_id: chatId, message_id: messageId }, signal, 3_000);
  }

  async answerCallback(id: string, signal: AbortSignal): Promise<void> {
    await this.request('answerCallbackQuery', { callback_query_id: id }, signal);
  }

  private async request(
    method: 'getUpdates' | 'sendMessage' | 'editMessageText' | 'deleteMessage' | 'answerCallbackQuery',
    body: object,
    signal: AbortSignal,
    timeoutMs = 5_000,
  ): Promise<unknown> {
    if (!this.token) throw new TelegramApiError();
    const response = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    });
    const payload: unknown = await response.json();
    if (response.ok && isRecord(payload) && payload.ok === true && 'result' in payload) return payload.result;
    if (isRecord(payload) && isRecord(payload.parameters)) {
      const retryAfter = payload.parameters.retry_after;
      if (typeof retryAfter === 'number' && Number.isSafeInteger(retryAfter) && retryAfter > 0) {
        throw new TelegramApiError(response.status, Math.min(retryAfter, 120) * 1_000);
      }
    }
    throw new TelegramApiError(response.status);
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
