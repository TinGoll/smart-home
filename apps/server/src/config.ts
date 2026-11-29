import { resolve } from 'node:path';

export function readServerPort(value: string | undefined): number {
  return readPort(value, 3000, 'SERVER_PORT');
}

export function readMqttPort(value: string | undefined): number {
  return readPort(value, 1883, 'MQTT_PORT');
}

export function readQuickControlOrigin(value: string | undefined): string | undefined {
  if (value === undefined) return;
  const url = URL.parse(value);
  if (url?.protocol !== 'https:' || url.origin !== value) {
    throw new Error('QUICK_CONTROL_ORIGIN must be an HTTPS origin without a path or trailing slash');
  }
  return url.origin;
}

export function readSqlitePath(value: string | undefined): string {
  const path = value ?? 'smart-home.sqlite';
  if (path.trim() === '' || path.includes('\0') || !/\.(sqlite|db)$/i.test(path)) {
    throw new Error('SQLITE_PATH must be a path ending in .sqlite or .db');
  }
  return resolve(__dirname, '../../..', path);
}

export function readAutomationTimeZone(value: string | undefined): string {
  const timeZone = value ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    if (!/^[A-Za-z][\w/+-]*$/.test(timeZone)) throw new Error();
    return new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone;
  } catch {
    throw new Error('AUTOMATIONS_TIME_ZONE must be an IANA time zone');
  }
}

function readPort(value: string | undefined, defaultPort: number, name: string): number {
  if (value === undefined) return defaultPort;

  const port = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} must be an integer between 1 and 65535`);
  }
  return port;
}
