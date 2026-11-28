import { resolve } from 'node:path';

export function readServerPort(value: string | undefined): number {
  return readPort(value, 3000, 'SERVER_PORT');
}

export function readMqttPort(value: string | undefined): number {
  return readPort(value, 1883, 'MQTT_PORT');
}

export function readSqlitePath(value: string | undefined): string {
  const path = value ?? 'smart-home.sqlite';
  if (path.trim() === '' || path.includes('\0') || !/\.(sqlite|db)$/i.test(path)) {
    throw new Error('SQLITE_PATH must be a path ending in .sqlite or .db');
  }
  return resolve(__dirname, '../../..', path);
}

function readPort(value: string | undefined, defaultPort: number, name: string): number {
  if (value === undefined) return defaultPort;

  const port = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} must be an integer between 1 and 65535`);
  }
  return port;
}
