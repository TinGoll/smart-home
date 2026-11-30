import type { AssistantHistoryMessage, SwitchState } from '@smart-home/shared';

export const ASSISTANT_PROVIDER = Symbol('ASSISTANT_PROVIDER');

export type AssistantReading = { kind: 'temperature' | 'power'; query: string };

export type AssistantIntent =
  | AssistantReading
  | { kind: 'set-power'; query: string; value: SwitchState }
  | { kind: 'chat'; text: string; remember?: string }
  | { kind: 'clarification' }
  | { kind: 'unsupported' };

export interface AssistantProvider {
  readonly includeSavedPreferences?: boolean;
  interpret(
    message: string, history?: readonly AssistantHistoryMessage[], profileName?: string,
    preferences?: readonly string[], allowAutomaticMemory?: boolean,
  ): AssistantIntent | Promise<AssistantIntent>;
}

export function normalizeAssistantText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}_-]+/gu, ' ').trim();
}

export function readLocalStatusQuestion(phrase: string): AssistantReading | undefined {
  if (/^(?:а )?что (?:сейчас )?с температурой(?: сейчас)?$/u.test(phrase)) return { kind: 'temperature', query: '' };
  const device = /^(?:а )?что (?:сейчас )?со? (лампой|лампочкой|светом|розеткой)(?: сейчас)?(?: ((?:в|на) .+))?$/u.exec(phrase);
  if (device) {
    const target = device[1] === 'розеткой' ? 'розетка' : 'лампа';
    return { kind: 'power', query: device[2] ? `${target} ${device[2]}` : target };
  }
  const temperature = /^(?:а )?(?:(?:какая |покажи )?(?:сейчас )?температур[ау]|сколько (?:сейчас )?градусов)(?: (.+))?$/u.exec(phrase);
  if (temperature) {
    const query = (temperature[1] ?? '').replace(/^сейчас(?: |$)/u, '').replace(/(?:^| )сейчас$/u, '');
    return { kind: 'temperature', query: query === 'дома' ? '' : query };
  }

  const power = /^(?:включен[аоы]?|выключен[аоы]?)(?: ли)? (.+)$/u.exec(phrase)?.[1]
    ?? /^(.+?) (?:сейчас )?(?:включен[аоы]?|выключен[аоы]?)(?: сейчас)?$/u.exec(phrase)?.[1]
    ?? /^(?:состояние|статус) (.+)$/u.exec(phrase)?.[1];
  return power ? { kind: 'power', query: power } : undefined;
}
