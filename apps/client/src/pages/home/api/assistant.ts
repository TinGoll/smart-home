import type { AssistantMessage } from '@smart-home/shared';

export async function sendAssistantMessage(message: AssistantMessage): Promise<string> {
  const response = await fetch('/api/assistant/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error('Assistant request failed');

  const data: unknown = await response.json();
  if (typeof data !== 'object' || data === null || !('reply' in data) || typeof data.reply !== 'string'
      || !data.reply.trim()) {
    throw new Error('Invalid assistant reply');
  }
  return data.reply;
}
