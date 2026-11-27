import { expect, it } from '@jest/globals';
import { readServerPort } from '../src/config';

it('uses the default port when SERVER_PORT is absent', () => {
  expect(readServerPort(undefined)).toBe(3000);
});

it.each([1, 3100, 65535])('accepts port %i', (port) => {
  expect(readServerPort(String(port))).toBe(port);
});

it.each(['', '0', '65536', '-1', '1.5', '3e3', 'abc'])('rejects port %j', (value) => {
  expect(() => readServerPort(value)).toThrow('SERVER_PORT');
});
