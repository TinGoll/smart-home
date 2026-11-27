import type { MqttClient } from 'mqtt';
import { deviceList, devices, readSetCommand, temperatureSensor, type SwitchState } from './devices.ts';

const baseTopic = 'zigbee2mqtt';
export const bridgeTopic = `${baseTopic}/bridge/state`;
const deviceListTopic = `${baseTopic}/bridge/devices`;
const temperatureTopic = `${baseTopic}/${temperatureSensor.friendly_name}`;
const online = { state: 'online' };
export const offline = { state: 'offline' };

type Log = (level: 'info' | 'warn', message: string) => void;

export function startSimulator(client: MqttClient, log: Log): () => Promise<void> {
  const switches = new Map<string, { stateTopic: string; state: SwitchState }>();
  for (const { friendly_name, initialState } of devices) {
    if ('state' in initialState) {
      const stateTopic = `${baseTopic}/${friendly_name}`;
      switches.set(`${stateTopic}/set`, { stateTopic, state: initialState.state });
    }
  }
  const availabilityTopics = devices.map(({ friendly_name }) => `${baseTopic}/${friendly_name}/availability`);
  let stopping = false;
  let onlineAnnounced = false;
  let errorLogged = false;

  const publish = (topic: string, payload: object, qos: 0 | 1 = 0) =>
    client.publishAsync(topic, JSON.stringify(payload), { qos, retain: true });

  const publishTemperature = () => publish(temperatureTopic, temperatureSensor.initialState);

  async function onConnect(): Promise<void> {
    if (stopping) return;
    const stream = client.stream;
    try {
      // MQTT 5 keeps the retain flag on live commands and suppresses retained replay on subscribe.
      await withDeadline(client.subscribeAsync([...switches.keys()], { qos: 0, rap: true, rh: 2 }), 5_000);
      if (stopping || !client.connected || client.stream !== stream) return;
      await withDeadline(Promise.all([
        publish(deviceListTopic, deviceList),
        ...Array.from(switches.values(), ({ stateTopic, state }) => publish(stateTopic, { state })),
        publishTemperature(),
        ...availabilityTopics.map((topic) => publish(topic, online)),
        publish(bridgeTopic, online),
      ]), 5_000);
      if (stopping || !client.connected || client.stream !== stream) return;
      onlineAnnounced = true;
      errorLogged = false;
      log('info', 'Zigbee2MQTT simulator online');
    } catch {
      if (stopping || client.stream !== stream) return;
      log('warn', 'MQTT simulator initialization failed');
      stream.destroy();
    }
  }

  // Wait for the QoS 0 report before processing another packet if the socket is backpressured.
  client.handleMessage = (packet, done) => {
    const device = switches.get(packet.topic);
    if (stopping || !client.connected || packet.retain || !device) return done();
    const state = readSetCommand(packet.payload);
    if (state === undefined || device.state === state) return done();
    device.state = state;
    const stream = client.stream;
    void withDeadline(publish(device.stateTopic, { state }), 5_000)
      .catch(() => { stream.destroy(); })
      .finally(() => { done(); });
  };

  client.on('connect', () => { void onConnect(); });
  client.on('close', () => {
    if (onlineAnnounced && !stopping) log('warn', 'Zigbee2MQTT simulator disconnected');
    onlineAnnounced = false;
  });
  client.on('error', () => {
    if (stopping || errorLogged) return;
    errorLogged = true;
    log('warn', 'MQTT simulator connection error');
  });

  const telemetry = setInterval(() => {
    if (!onlineAnnounced || !client.connected) return;
    const stream = client.stream;
    void withDeadline(publishTemperature(), 5_000).catch(() => { stream.destroy(); });
  }, 30_000);
  client.connect();

  return async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(telemetry);
    client.options.reconnectPeriod = 0;
    try {
      if (client.connected) {
        await withDeadline(Promise.all([
          ...availabilityTopics.map((topic) => publish(topic, offline, 1)),
          publish(bridgeTopic, offline, 1),
        ]), 1_500);
      }
      await withDeadline(client.endAsync(!client.connected), 500);
    } catch {
      client.end(true);
      client.stream.destroy();
      throw new Error('MQTT simulator shutdown did not complete normally');
    }
  };
}

async function withDeadline<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error('MQTT operation timed out')), timeoutMs);
  });
  try {
    return await Promise.race([operation, deadline]);
  } finally {
    clearTimeout(timeout);
  }
}
