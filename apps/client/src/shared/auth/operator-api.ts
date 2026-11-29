import type { AssistantOperatorSession } from '@smart-home/shared';

const endpoint = '/api/assistant/session';

export function readOperatorSession(value: unknown): AssistantOperatorSession | null {
  if (typeof value !== 'object' || value === null || !('token' in value) || !('expiresAt' in value)
      || typeof value.token !== 'string' || !/^[0-9a-f]{64}$/u.test(value.token)
      || typeof value.expiresAt !== 'string' || !(Date.parse(value.expiresAt) > Date.now())) {
    return null;
  }
  return { token: value.token, expiresAt: value.expiresAt };
}

export async function loginOperator(token: string): Promise<AssistantOperatorSession | null> {
  const response = await fetch(endpoint, {
    method: 'POST', headers: new Headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ token }), cache: 'no-store', signal: AbortSignal.timeout(5_000),
  });
  if (response.status === 400 || response.status === 401) return null;
  if (!response.ok) throw new Error('Operator login failed');

  const session = readOperatorSession(await response.json());
  if (!session) throw new Error('Invalid operator session');
  return session;
}

export async function logoutOperator(token: string): Promise<void> {
  const response = await fetch(endpoint, {
    method: 'DELETE', headers: new Headers({ Authorization: `Bearer ${token}` }),
    cache: 'no-store', signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error('Operator logout failed');
}
