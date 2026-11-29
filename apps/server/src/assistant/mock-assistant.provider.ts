import { Injectable } from '@nestjs/common';
import type { AssistantHistoryMessage } from '@smart-home/shared';
import { normalizeAssistantText, readLocalStatusQuestion, type AssistantIntent, type AssistantProvider } from './assistant-provider';

@Injectable()
export class MockAssistantProvider implements AssistantProvider {
  interpret(message: string, _history?: readonly AssistantHistoryMessage[], profileName?: string): AssistantIntent {
    const phrase = normalizeAssistantText(message);
    const action = /^(включи|выключи|включить|выключить) (.+)$/u.exec(phrase);
    if (action?.[2]) {
      return { kind: 'set-power', query: action[2], value: action[1]?.startsWith('выключ') ? 'OFF' : 'ON' };
    }
    const reading = readLocalStatusQuestion(phrase);
    if (reading) return reading;

    const address = profileName ? `, ${profileName}` : '';
    if (/^(?:дважды два|два плюс два|2\s*[×*+]\s*2)\s*(?:[—–=-]\s*)?(?:четыре|4)[.!]?$/iu.test(message.trim())) {
      return { kind: 'chat', text: `Верно${address}. Но ты мог бы выбрать задачку посложнее.` };
    }
    if (/^(?:(?:папсель )?ты (?:опять |снова )?(?:все (?:напутал|перепутал)|ошибся|врешь|дурак|тупой)|дурак|тупица)$/u.test(phrase)) {
      return { kind: 'chat', text: `Так и запишу${address}. Роме пожалуюсь.` };
    }
    if (/^(?:привет(?: папсель)?|кто ты|как тебя зовут)$/u.test(phrase)) {
      return { kind: 'chat', text: `Я Папсель${address}. Ну что, у тебя вопрос или будем экономить слова?` };
    }
    return { kind: 'chat', text: `Задай вопрос про температуру или питание${address}. Тут у меня хотя бы есть показания.` };
  }
}
