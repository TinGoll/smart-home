export const quickControlRoute = '/quick-control/:deviceId';

export function quickControlPath(id: string): string {
  return `/quick-control/${encodeURIComponent(id)}`;
}
