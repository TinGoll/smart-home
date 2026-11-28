import type { AutomationDraft, AutomationRule, AutomationRun, AutomationsView } from '@smart-home/shared';
import useSWR from 'swr';

const endpoint = '/api/automations';
const ruleId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const deviceId = /^0x[0-9a-f]{16}$/;
const timeFormat = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const outcomes = new Set<unknown>(['accepted', 'already-reported', 'unavailable', 'busy', 'invalid-device', 'failed']);

export class AutomationRequestError extends Error {
  constructor(readonly status: number) {
    super('Automation request failed');
  }
}

export function useAutomations() {
  return useSWR<AutomationsView, Error>(endpoint, getAutomations, {
    errorRetryCount: 3, errorRetryInterval: 3_000, refreshInterval: 3_000,
  });
}

export function createAutomation(draft: AutomationDraft): Promise<void> {
  return writeAutomation('POST', '', draft);
}

export function setAutomationEnabled(id: string, enabled: boolean): Promise<void> {
  return writeAutomation('PUT', '/' + encodeURIComponent(id) + '/enabled', { enabled });
}

export function deleteAutomation(id: string): Promise<void> {
  return writeAutomation('DELETE', '/' + encodeURIComponent(id));
}

async function getAutomations(): Promise<AutomationsView> {
  const response = await fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new AutomationRequestError(response.status);
  const value: unknown = await response.json();
  if (!isRecord(value) || !Array.isArray(value.rules) || !value.rules.every(isRule)
      || !Array.isArray(value.runs) || !value.runs.every(isRun) || typeof value.timeZone !== 'string') {
    throw new Error('Invalid automations response');
  }
  // Check the time zone before passing it to the journal formatter.
  new Intl.DateTimeFormat('ru-RU', { timeZone: value.timeZone });
  return { rules: value.rules, runs: value.runs, timeZone: value.timeZone };
}

async function writeAutomation(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: object): Promise<void> {
  const response = await fetch(endpoint + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new AutomationRequestError(response.status);
}

function isRule(value: unknown): value is AutomationRule {
  if (!isRecord(value) || typeof value.id !== 'string' || !ruleId.test(value.id)
      || typeof value.name !== 'string' || typeof value.enabled !== 'boolean'
      || !isRecord(value.action) || !isDeviceId(value.action.deviceId)
      || (value.action.value !== 'ON' && value.action.value !== 'OFF') || !isRecord(value.trigger)) return false;
  const trigger = value.trigger;
  if (trigger.kind === 'daily') return typeof trigger.time === 'string' && timeFormat.test(trigger.time);
  return trigger.kind === 'temperature' && isDeviceId(trigger.deviceId)
    && (trigger.comparison === 'above' || trigger.comparison === 'below')
    && typeof trigger.threshold === 'number' && Number.isFinite(trigger.threshold);
}

function isRun(value: unknown): value is AutomationRun {
  return isRecord(value) && typeof value.id === 'number' && Number.isSafeInteger(value.id)
    && typeof value.ruleId === 'string' && ruleId.test(value.ruleId) && typeof value.ruleName === 'string'
    && typeof value.occurredAt === 'string' && Number.isFinite(Date.parse(value.occurredAt))
    && outcomes.has(value.outcome);
}

function isDeviceId(value: unknown): boolean {
  return typeof value === 'string' && deviceId.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
