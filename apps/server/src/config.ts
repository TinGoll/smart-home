export function readServerPort(value: string | undefined): number {
  return readPort(value, 3000, 'SERVER_PORT');
}

export function readMqttPort(value: string | undefined): number {
  return readPort(value, 1883, 'MQTT_PORT');
}

function readPort(value: string | undefined, defaultPort: number, name: string): number {
  if (value === undefined) return defaultPort;

  const port = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} must be an integer between 1 and 65535`);
  }
  return port;
}
