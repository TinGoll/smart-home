import type { AssistantHistoryMessage } from '@smart-home/shared';
import { normalizeAssistantText } from './assistant-provider';

export type AssistantMemoryCommand =
  | { kind: 'remember'; text: string }
  | { kind: 'list'; page: number }
  | { kind: 'recall-likes'; food: boolean }
  | { kind: 'edit'; id: number; text: string }
  | { kind: 'forget'; id: number }
  | { kind: 'invalid' };

export const memoryReplyPrefix = 'Память Папселя.\n';
export const recallMemoryReply = {
  lead: 'Помню, ты говорил',
  empty: 'Пока не помню, что ты любишь. Скажи «Запомни, что…», и я буду помнить.',
  failed: 'Сейчас не получается заглянуть в память. Попробуй ещё раз.',
};

export function readMemoryCommand(message: string): AssistantMemoryCommand | undefined {
  const phrase = message.normalize('NFC').trim().replace(/^пожалуйста[,!]?\s+/iu, '');

  if (/^запомни(?=$|[\s:,.!?])/iu.test(phrase)) {
    const text = phrase.replace(/^запомни[\s:,]*/iu, '').replace(/^что(?=$|[\s:,.!?])[\s:,]*/iu, '');
    return text && !/^[.!?]+$/u.test(text) ? { kind: 'remember', text } : { kind: 'invalid' };
  }
  if (/^что\s+ты\s+обо\s+мне\s+помнишь[\s.!?]*$/iu.test(phrase)) return { kind: 'list', page: 1 };
  if (/^покажи\s+память(?=$|[\s,.!?])/iu.test(phrase)) {
    const match = /^покажи\s+память(?:[\s,]+страница\s+(\d+))?[\s.!?]*$/iu.exec(phrase);
    const page = readPositiveSafeInteger(match?.[1] ?? '1');
    return match && page !== undefined ? { kind: 'list', page } : { kind: 'invalid' };
  }
  if (/^исправь\s+запись(?=$|[\s:,.!?])/iu.test(phrase)) {
    const match = /^исправь\s+запись\s+(?:№\s*)?(\d+)\s*:\s*(.+)$/isu.exec(phrase);
    const id = readPositiveSafeInteger(match?.[1]);
    const text = match?.[2];
    return id !== undefined && text ? { kind: 'edit', id, text } : { kind: 'invalid' };
  }
  if (/^забудь\s+запись(?=$|[\s:,.!?])/iu.test(phrase)) {
    const match = /^забудь\s+запись\s+(?:№\s*)?(\d+)[\s.!?]*$/iu.exec(phrase);
    const id = readPositiveSafeInteger(match?.[1]);
    return id === undefined ? { kind: 'invalid' } : { kind: 'forget', id };
  }
  return readRecallQuestion(phrase);
}

export function isCloudHistoryEntry(entry: AssistantHistoryMessage): boolean {
  if (entry.role === 'user') return readMemoryCommand(entry.content) === undefined;
  const { content } = entry;
  // Older clients may resend the reply after its question has fallen out of history.
  return !content.startsWith(memoryReplyPrefix)
    && !content.startsWith(`${recallMemoryReply.lead}, что `)
    && !content.startsWith(`${recallMemoryReply.lead}: «`)
    && content !== recallMemoryReply.empty && content !== recallMemoryReply.failed;
}

function readRecallQuestion(phrase: string): AssistantMemoryCommand | undefined {
  const question = normalizeAssistantText(phrase)
    .replace(/^(?:(?:а|папсель|(?:ты )?помнишь(?: ли ты)?) )+/u, '')
    .replace(/ папсель$/u, '');
  const likes = /^что я (?:больше всего )?люб(?:лю|ою)(?: (поесть|есть|кушать|из еды|из блюд))?$/u.exec(question);
  if (likes) return { kind: 'recall-likes', food: likes[1] !== undefined };
  if (/^что из (?:еды|блюд) я люб(?:лю|ою)$/u.test(question)
      || /^какое блюдо я люб(?:лю|ою)(?: (?:больше всего|поесть|есть))?$/u.test(question)
      || /^какое (?:мое|у меня) любимое блюдо$/u.test(question)
      || /^какая (?:моя|у меня) любимая еда$/u.test(question)) {
    return { kind: 'recall-likes', food: true };
  }
  return undefined;
}

function readPositiveSafeInteger(value: string | undefined): number | undefined {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}
