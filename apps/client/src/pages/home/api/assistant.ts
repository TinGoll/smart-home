import type {
  AssistantActionResult, AssistantDecision, AssistantMessage, AssistantOperatorSession, AssistantPowerProposal, AssistantReply,
  TelegramLinkCode, TelegramLinkStatus,
} from '@smart-home/shared';
import { isDeviceCommandOutcome } from '@/shared/api/device-payload';

class AssistantMessageError extends Error {
  constructor(readonly status: number) {
    super('Assistant request failed');
  }
}

export async function sendAssistantMessage(message: AssistantMessage, sessionToken?: string): Promise<AssistantReply> {
  const response = await requestAssistant('messages', 'POST', message, sessionToken, 25_000);
  if (!response.ok) throw new AssistantMessageError(response.status);

  const data: unknown = await response.json();
  if (!isRecord(data) || typeof data.reply !== 'string' || !data.reply.trim()
      || (data.requiresOperator !== undefined && data.requiresOperator !== true)
      || (data.proposal !== undefined && !isProposal(data.proposal))
      || (data.requiresOperator && data.proposal)) {
    throw new Error('Invalid assistant reply');
  }
  return { reply: data.reply, requiresOperator: data.requiresOperator, proposal: data.proposal };
}

export function getAssistantMessageError(error: unknown): string {
  const status = error instanceof AssistantMessageError ? error.status : undefined;
  if (status === 429) return 'У ассистента слишком много запросов. Подождите немного и отправьте сообщение ещё раз.';
  if (status === 502) return 'OpenRouter вернул ответ, который не удалось прочитать. Отправьте сообщение ещё раз.';
  if (status === 503) return 'Облачный чат временно недоступен. Если ошибка повторяется, проверьте подключение сервера и ключ OpenRouter.';
  if (status === 504 || (error instanceof DOMException && error.name === 'TimeoutError')) {
    return 'Ассистент не успел ответить. Попробуйте отправить сообщение ещё раз.';
  }
  return 'Ассистент сейчас недоступен. Попробуйте отправить сообщение ещё раз.';
}

export async function loginAssistantOperator(token: string): Promise<AssistantOperatorSession | null> {
  const response = await requestAssistant('session', 'POST', { token });
  if (response.status === 400 || response.status === 401) return null;
  if (!response.ok) throw new Error('Operator login failed');

  const data: unknown = await response.json();
  if (!isRecord(data) || typeof data.token !== 'string' || data.token.length !== 64
      || !/^[0-9a-f]+$/u.test(data.token) || !isTime(data.expiresAt)) {
    throw new Error('Invalid operator session');
  }
  return { token: data.token, expiresAt: data.expiresAt };
}

export async function logoutAssistantOperator(token: string): Promise<void> {
  const response = await requestAssistant('session', 'DELETE', undefined, token);
  if (!response.ok) throw new Error('Operator logout failed');
}

export async function decideAssistantAction(
  id: string, decision: AssistantDecision, token: string,
): Promise<AssistantActionResult['outcome'] | 'session-expired' | 'confirmation-unavailable'> {
  const response = await requestAssistant(`confirmations/${encodeURIComponent(id)}`, 'POST', { decision }, token);
  if (response.status === 401) return 'session-expired';
  if (response.status === 410) return 'confirmation-unavailable';
  if (!response.ok) throw new Error('Assistant decision failed');

  const data: unknown = await response.json();
  if (!isRecord(data) || (data.outcome !== 'cancelled' && !isDeviceCommandOutcome(data.outcome))) {
    throw new Error('Invalid assistant action result');
  }
  return data.outcome;
}

export class TelegramOperatorExpired extends Error {}

export async function getTelegramLinkStatus(token: string): Promise<TelegramLinkStatus> {
  const response = await requestTelegramLink('telegram', 'GET', token);
  const data: unknown = await response.json();
  if (!isRecord(data) || typeof data.enabled !== 'boolean' || typeof data.linked !== 'boolean') {
    throw new Error('Invalid Telegram link status');
  }
  return { enabled: data.enabled, linked: data.linked };
}

export async function issueTelegramCode(token: string): Promise<TelegramLinkCode> {
  const response = await requestTelegramLink('telegram/code', 'POST', token);
  const data: unknown = await response.json();
  if (!isRecord(data) || typeof data.code !== 'string' || !/^[0-9a-f]{32}$/u.test(data.code) || !isTime(data.expiresAt)) {
    throw new Error('Invalid Telegram link code');
  }
  return { code: data.code, expiresAt: data.expiresAt };
}

export async function revokeTelegramLink(token: string): Promise<void> {
  await requestTelegramLink('telegram', 'DELETE', token);
}

async function requestTelegramLink(path: string, method: 'GET' | 'POST' | 'DELETE', token: string): Promise<Response> {
  const response = await requestAssistant(path, method, undefined, token);
  if (response.status === 401) throw new TelegramOperatorExpired();
  if (!response.ok) throw new Error('Telegram link request failed');
  return response;
}

function requestAssistant(
  path: string, method: 'GET' | 'POST' | 'DELETE', body?: object, token?: string, timeout = 5_000,
): Promise<Response> {
  const headers = new Headers();
  if (body) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(`/api/assistant/${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', signal: AbortSignal.timeout(timeout),
  });
}

function isProposal(value: unknown): value is AssistantPowerProposal {
  return isRecord(value) && typeof value.id === 'string' && /^[0-9a-f-]{36}$/u.test(value.id)
    && typeof value.device === 'string' && Boolean(value.device.trim())
    && (value.value === 'ON' || value.value === 'OFF') && isTime(value.expiresAt);
}

function isTime(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
