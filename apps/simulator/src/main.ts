import { connect } from 'mqtt';
import { bridgeTopic, offline, startSimulator } from './simulator.ts';

function log(level: 'info' | 'warn' | 'error', message: string): void {
  const entry = JSON.stringify({ level, message });
  if (level === 'info') console.log(entry);
  else console.error(entry);
}

function main(): void {
  const value = process.env.MQTT_PORT ?? '1883';
  const port = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('MQTT_PORT must be an integer between 1 and 65535');
  }

  const client = connect({
    protocol: 'mqtt',
    hostname: '127.0.0.1',
    port,
    protocolVersion: 5,
    clean: true,
    manualConnect: true,
    queueQoSZero: false,
    resubscribe: false,
    connectTimeout: 5_000,
    reconnectPeriod: 2_000,
    properties: { maximumPacketSize: 4_096 },
    will: { topic: bridgeTopic, payload: JSON.stringify(offline), qos: 1, retain: true },
  });

  const stop = startSimulator(client, log);
  const shutdown = () => {
    void stop().catch(() => {
      log('error', 'MQTT simulator shutdown did not complete normally');
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

try {
  main();
} catch (error) {
  log('error', error instanceof Error ? error.message : 'Simulator startup failed');
  process.exitCode = 1;
}
