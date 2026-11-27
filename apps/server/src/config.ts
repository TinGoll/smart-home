export function readServerPort(value: string | undefined): number {
  if (value === undefined) return 3000;

  const port = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SERVER_PORT must be an integer between 1 and 65535');
  }
  return port;
}
