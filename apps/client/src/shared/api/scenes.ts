import type { DevicePowerAction, Scene, SceneActionResult, SceneDraft, SceneRun } from '@smart-home/shared';
import useSWR from 'swr';
import { isDeviceCommandOutcome, isDeviceId } from './device-payload';

const endpoint = '/api/scenes';
const sceneIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const sceneActionLimit = 16;

export class SceneRequestError extends Error {
  constructor(readonly status: number) {
    super('Scene request failed');
  }
}

export function useScenes() {
  return useSWR<Scene[], Error>(endpoint, async () => {
    const response = await requestScenes('GET', '');
    const value: unknown = await response.json();
    if (!Array.isArray(value) || !value.every(isScene)) throw new Error('Invalid scenes response');
    return value;
  }, { errorRetryCount: 3, errorRetryInterval: 3_000 });
}

export async function saveScene(draft: SceneDraft, id?: string): Promise<void> {
  await requestScenes(id ? 'PUT' : 'POST', id ? '/' + encodeURIComponent(id) : '', draft);
}

export async function deleteScene(id: string): Promise<void> {
  await requestScenes('DELETE', '/' + encodeURIComponent(id));
}

export async function runScene(id: string): Promise<SceneRun> {
  const response = await requestScenes('POST', '/' + encodeURIComponent(id) + '/run');
  const value: unknown = await response.json();
  if (!isRecord(value) || value.sceneId !== id || typeof value.sceneName !== 'string'
      || !Array.isArray(value.results) || !validActions(value.results, isResult)) {
    throw new Error('Invalid scene run response');
  }
  return { sceneId: id, sceneName: value.sceneName, results: value.results };
}

async function requestScenes(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: SceneDraft): Promise<Response> {
  const response = await fetch(endpoint + path, {
    method,
    cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new SceneRequestError(response.status);
  return response;
}

function isScene(value: unknown): value is Scene {
  return isRecord(value) && typeof value.id === 'string' && sceneIdPattern.test(value.id)
    && typeof value.name === 'string' && Array.isArray(value.actions) && validActions(value.actions, isAction);
}

function validActions<T extends DevicePowerAction>(values: unknown[], check: (value: unknown) => value is T): values is T[] {
  return values.length > 0 && values.length <= sceneActionLimit && values.every(check)
    && new Set(values.map(({ deviceId }) => deviceId)).size === values.length;
}

function isAction(value: unknown): value is DevicePowerAction {
  return isRecord(value) && isDeviceId(value.deviceId) && (value.value === 'ON' || value.value === 'OFF');
}

function isResult(value: unknown): value is SceneActionResult {
  return isRecord(value) && isDeviceCommandOutcome(value.outcome) && isAction(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
