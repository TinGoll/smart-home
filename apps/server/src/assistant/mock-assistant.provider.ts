import { Injectable } from '@nestjs/common';
import { normalizeAssistantText, readLocalStatusQuestion, type AssistantIntent, type AssistantProvider } from './assistant-provider';

@Injectable()
export class MockAssistantProvider implements AssistantProvider {
  interpret(message: string): AssistantIntent {
    const phrase = normalizeAssistantText(message);
    const action = /^(включи|выключи|включить|выключить) (.+)$/u.exec(phrase);
    if (action?.[2]) {
      return { kind: 'set-power', query: action[2], value: action[1]?.startsWith('выключ') ? 'OFF' : 'ON' };
    }
    return readLocalStatusQuestion(phrase) ?? { kind: 'unsupported' };
  }
}
