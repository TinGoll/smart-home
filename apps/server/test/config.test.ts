import { describe, expect, it } from '@jest/globals';
import { readMqttPort, readServerPort } from '../src/config';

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
