import { describe, expect, it } from '@jest/globals';
import { join } from 'node:path';
import { readAutomationTimeZone, readMqttPort, readQuickControlOrigin, readServerPort, readSqlitePath } from '../src/config';

describe.each([
  ['SERVER_PORT', 3000, readServerPort],
  ['MQTT_PORT', 1883, readMqttPort],
] as const)('%s', (name, defaultPort, readPort) => {
  it('uses the default port when the variable is absent', () => {
    expect(readPort(undefined)).toBe(defaultPort);
  });

  it.each([1, 3100, 65535])('accepts port %i', (port) => {
    expect(readPort(String(port))).toBe(port);
  });

  it.each(['', '0', '65536', '-1', '1.5', '3e3', 'abc'])('rejects port %j', (value) => {
    expect(() => readPort(value)).toThrow(name);
  });
});

it('resolves the default and relative SQLite paths from the repository root', () => {
  expect(readSqlitePath(undefined)).toBe(join(__dirname, '../../..', 'smart-home.sqlite'));
  expect(readSqlitePath('local/home.db')).toBe(join(__dirname, '../../..', 'local/home.db'));
  const absolute = join(__dirname, 'home.sqlite');
  expect(readSqlitePath(absolute)).toBe(absolute);
});

it.each(['', ' ', ':memory:', 'home.txt'])('rejects SQLite path %j', (path) => {
  expect(() => readSqlitePath(path)).toThrow('SQLITE_PATH');
});

it('uses the system time zone by default and accepts a configured named zone', () => {
  expect(readAutomationTimeZone(undefined)).toBe(new Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(readAutomationTimeZone('Europe/Moscow')).toBe('Europe/Moscow');
  expect(() => readAutomationTimeZone('+00:00')).toThrow('AUTOMATIONS_TIME_ZONE');
  expect(() => readAutomationTimeZone('Europe/Unknown')).toThrow('AUTOMATIONS_TIME_ZONE');
});

it('accepts only a canonical HTTPS origin for phone access', () => {
  expect(readQuickControlOrigin(undefined)).toBeUndefined();
  expect(readQuickControlOrigin('https://192.168.1.20:8443')).toBe('https://192.168.1.20:8443');
  for (const value of ['', 'http://192.168.1.20:8443', 'https://home.local/', 'https://home.local/path',
    'https://home.local?url=secret', 'https://user:secret@home.local', 'https://home.local#']) {
    expect(() => readQuickControlOrigin(value)).toThrow('QUICK_CONTROL_ORIGIN');
  }
});
