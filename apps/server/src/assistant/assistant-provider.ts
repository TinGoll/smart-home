import type { SwitchState } from '@smart-home/shared';

export const ASSISTANT_PROVIDER = Symbol('ASSISTANT_PROVIDER');

export type AssistantIntent =
  | { kind: 'temperature' | 'power'; query: string }
  | { kind: 'set-power'; query: string; value: SwitchState }
  | { kind: 'unsupported' };

export interface AssistantProvider {
  interpret(message: string): AssistantIntent | Promise<AssistantIntent>;
}

export function normalizeAssistantText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}_-]+/gu, ' ').trim();
}
