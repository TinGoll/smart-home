import { Injectable } from '@nestjs/common';
import { normalizeAssistantText, type AssistantIntent, type AssistantProvider } from './assistant-provider';

@Injectable()
export class MockAssistantProvider implements AssistantProvider {
  interpret(message: string): AssistantIntent {
    const phrase = normalizeAssistantText(message);
    const temperature = /^(?:(?:какая |покажи )?температур[ау]|сколько градусов)(?: (.+))?$/u.exec(phrase);
    if (temperature) return { kind: 'temperature', query: temperature[1] ?? '' };

    const power = /^(?:включен[аоы]?|выключен[аоы]?)(?: ли)? (.+)$/u.exec(phrase)?.[1]
      ?? /^(.+?) (?:сейчас )?(?:включен[аоы]?|выключен[аоы]?)(?: сейчас)?$/u.exec(phrase)?.[1]
      ?? /^(?:состояние|статус) (.+)$/u.exec(phrase)?.[1];
    return power ? { kind: 'power', query: power } : { kind: 'unsupported' };
  }
}
