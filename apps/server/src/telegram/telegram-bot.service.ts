import { setTimeout as delay } from 'node:timers/promises';
import { GoneException, Injectable, Logger, UnauthorizedException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import type { AssistantActionResult, AssistantHistoryMessage } from '@smart-home/shared';
import { AssistantControlService } from '../assistant/assistant-control.service';
import { AssistantService } from '../assistant/assistant.service';
import { isRecord, TelegramApi, TelegramApiError } from './telegram-api';
import { TelegramLinkService, type TelegramIdentity } from './telegram-link.service';

const linkRequired = 'Открой «Папсель» → «Telegram» в Smart Home и пришли сюда команду /link с полученным кодом.';
const outcomeMessages: Record<AssistantActionResult['outcome'], string> = {
  accepted: 'Команда отправлена. Жду отчёт устройства.',
  'already-reported': 'Последний отчёт устройства уже показывает нужное состояние.',
  unavailable: 'Устройство или связь недоступны.',
  busy: 'Уже выполняется другая команда.',
  'invalid-device': 'Устройство отсутствует или действие недоступно.',
  failed: 'Команду отправить не удалось.',
  cancelled: 'Действие отменено.',
};
const reportMessages = {
  ON: 'Устройство подтвердило включение.',
  OFF: 'Устройство подтвердило выключение.',
};

@Injectable()
export class TelegramBotService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TelegramBotService.name);
  private readonly shutdown = new AbortController();
  private task: Promise<void> | undefined;

  constructor(
    private readonly telegram: TelegramApi,
    private readonly links: TelegramLinkService,
    private readonly assistant: AssistantService,
    private readonly control: AssistantControlService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.links.enabled) this.task = this.poll(this.shutdown.signal);
  }

  async onModuleDestroy(): Promise<void> {
    this.shutdown.abort();
    await this.task;
  }

  private async poll(signal: AbortSignal): Promise<void> {
    let offset: number | undefined;
    let backoffMs = 1_000;
    while (!signal.aborted) {
      try {
        const updates = await this.telegram.getUpdates(offset, signal);
        if (updates.length === 0) offset = undefined;
        for (const update of updates) {
          if (signal.aborted) return;
          if (!isRecord(update) || !positiveInteger(update.update_id) || (offset !== undefined && update.update_id < offset)) continue;
          offset = update.update_id + 1;
          if (isRecord(update.message)) await this.handleMessage(update.message, signal);
          else if (isRecord(update.callback_query)) await this.handleCallback(update.callback_query, signal);
        }
        backoffMs = 1_000;
      } catch (error) {
        if (signal.aborted) return;
        const telegramError = error instanceof TelegramApiError ? error : undefined;
        const retryAfter = telegramError?.retryAfterMs ?? 0;
        this.logger.warn(telegramError?.status === 409
          ? 'Telegram polling conflict; check the webhook and other bot instances'
          : 'Telegram update failed; retrying');
        await delay(Math.max(backoffMs, retryAfter), undefined, { signal }).catch(() => undefined);
        backoffMs = Math.min(2 * backoffMs, 60_000);
      }
    }
  }

  private async handleMessage(message: Record<string, unknown>, signal: AbortSignal): Promise<void> {
    const identity = privateIdentity(message.from, message.chat);
    if (!identity || typeof message.text !== 'string' || !message.text.trim()) return;
    const text = message.text.trim();
    const { chatId } = identity;
    if (/^\/link(?:\s|$)/u.test(text)) {
      const code = /^\/link\s+([0-9a-f]{32})$/u.exec(text)?.[1];
      const linked = code ? await this.links.exchange(code, identity) : false;
      if (signal.aborted) return;
      await this.telegram.sendMessage(chatId, linked
        ? 'Telegram привязан. Я Папсель. Спроси про лампу или температуру.'
        : 'Код не подошёл. Проверь привязку или получи новый код в Smart Home.', signal);
      return;
    }

    const link = this.links.find(identity);
    if (!link || text === '/start') {
      await this.telegram.sendMessage(chatId, link
        ? 'Аккаунт привязан. Я Папсель. Спроси про лампу или температуру.'
        : linkRequired, signal);
      return;
    }
    if (text.length > 500) {
      await this.telegram.sendMessage(chatId, 'Сократи сообщение до 500 символов.', signal);
      return;
    }

    const firstName = isRecord(message.from) ? message.from.first_name : undefined;
    const [waitingMessageId, reply] = await Promise.all([
      this.telegram.sendWaitingMessage(chatId, signal).catch(() => undefined),
      this.assistant.reply(text, link.operator, link.history, firstName).catch(() => ({
        reply: 'Папсель сейчас недоступен. Попробуй ещё раз или открой Smart Home.',
        proposal: undefined,
      })),
    ]);
    const { proposal } = reply;
    const answer = reply.reply;
    const buttons = proposal ? [
      { text: 'Подтвердить', callback_data: `confirm:${proposal.id}` },
      { text: 'Отменить', callback_data: `cancel:${proposal.id}` },
    ] : undefined;
    const canReply = () => !signal.aborted && this.links.find(identity) === link;
    let edited = false;
    if (waitingMessageId !== undefined && !signal.aborted) {
      if (canReply()) {
        edited = await this.telegram.editMessage(chatId, waitingMessageId, answer, signal, buttons)
          .then(() => true, () => false);
      }
      if (!edited && !signal.aborted) {
        await this.telegram.deleteMessage(chatId, waitingMessageId, signal).catch(() => undefined);
      }
    }
    if (!canReply()) return;
    if (!edited) await this.telegram.sendMessage(chatId, answer, signal, buttons);
    if (this.links.find(identity) !== link) return;
    link.history = link.history.concat(
      { role: 'user', content: text },
      { role: 'assistant', content: answer.slice(0, 2_000) },
    ).slice(-10);
  }

  private async handleCallback(callback: Record<string, unknown>, signal: AbortSignal): Promise<void> {
    if (!isRecord(callback.message) || typeof callback.id !== 'string' || !callback.id || callback.id.length > 256
        || typeof callback.data !== 'string' || callback.data.length > 64) return;
    const identity = privateIdentity(callback.from, callback.message.chat);
    if (!identity) return;
    const match = /^(confirm|cancel):([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/u.exec(callback.data);
    const decision = match?.[1];
    const id = match?.[2];
    if ((decision !== 'confirm' && decision !== 'cancel') || id === undefined) return;

    const link = this.links.find(identity);
    await this.telegram.answerCallback(callback.id, signal);
    if (signal.aborted) return;
    if (!link || this.links.find(identity) !== link) {
      await this.telegram.sendMessage(identity.chatId, linkRequired, signal);
      return;
    }
    const canReply = () => !signal.aborted && this.links.find(identity) === link;
    let result;
    try {
      result = await this.control.decideWithReport(link.operator, id, decision);
    } catch (error) {
      if (!canReply()) return;
      let answer: string;
      if (error instanceof GoneException) answer = 'Подтверждение недоступно. Отправь команду снова.';
      else if (error instanceof UnauthorizedException) answer = linkRequired;
      else answer = 'Не удалось получить результат. Проверь состояние устройства.';
      await this.telegram.sendMessage(identity.chatId, answer, signal);
      if (canReply()) link.history = link.history.concat({ role: 'assistant', content: answer }).slice(-10);
      return;
    }
    if (!canReply()) return;

    const messageId = positiveInteger(callback.message.message_id) ? callback.message.message_id : undefined;
    const show = (text: string) => this.updateConfirmation(identity.chatId, messageId, text, signal, canReply);
    const logUpdateError = () => { this.logger.warn('Telegram confirmation update failed'); };
    const answer = `${result.device} — ${outcomeMessages[result.outcome]}`;
    await show(answer).catch(logUpdateError);
    if (!canReply()) return;
    const entry: AssistantHistoryMessage = { role: 'assistant', content: answer };
    link.history = link.history.concat(entry).slice(-10);

    if (result.outcome === 'accepted') {
      void result.report.then(async (state) => {
        const status = state === undefined ? 'Устройство не подтвердило переключение.' : reportMessages[state];
        const text = `${result.device} — ${status}`;
        await show(text);
        if (canReply()) {
          link.history = link.history.map((item) => item === entry ? { ...entry, content: text } : item);
        }
      }).catch(logUpdateError);
    }
  }

  private async updateConfirmation(
    chatId: string, messageId: number | undefined, text: string, signal: AbortSignal, canReply: () => boolean,
  ): Promise<void> {
    if (!canReply()) return;
    if (messageId !== undefined) {
      const edited = await this.telegram.editMessage(chatId, messageId, text, signal).then(() => true, () => false);
      if (edited) return;
    }
    if (canReply()) await this.telegram.sendMessage(chatId, text, signal);
  }
}

function privateIdentity(from: unknown, chat: unknown): TelegramIdentity | undefined {
  if (!isRecord(from) || from.is_bot !== false || !positiveInteger(from.id)
      || !isRecord(chat) || chat.type !== 'private' || !positiveInteger(chat.id)) return;
  return { userId: String(from.id), chatId: String(chat.id) };
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < Number.MAX_SAFE_INTEGER;
}
