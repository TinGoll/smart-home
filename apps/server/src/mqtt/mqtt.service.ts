import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { MqttClient, type IPublishPacket } from 'mqtt';

type MessageHandler = (topic: string, payload: Buffer, retained: boolean) => void | Promise<void>;

@Injectable()
export class MqttService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MqttService.name);
  private stopping = false;

  constructor(private readonly client: MqttClient) {}

  onModuleInit(): void {
    let wasConnected = false;
    let errorLogged = false;
    this.client.on('connect', () => {
      wasConnected = true;
      errorLogged = false;
      this.logger.log('MQTT connected');
    });
    this.client.on('close', () => {
      if (wasConnected && !this.stopping) this.logger.warn('MQTT disconnected');
      wasConnected = false;
    });
    this.client.on('error', () => {
      if (errorLogged || this.stopping) return;
      errorLogged = true;
      this.logger.warn('MQTT connection error');
    });
    this.client.connect();
  }

  get connected(): boolean {
    return this.client.connected && !this.stopping;
  }

  async publish(topic: string, payload: string | Buffer): Promise<void> {
    this.requireConnection();
    if (/[+#]/.test(topic)) throw new Error('Invalid MQTT topic');
    validateTopicString(topic);
    await this.withDeadline(this.client.publishAsync(topic, payload, { qos: 0, retain: false }));
  }

  async subscribe(filter: string): Promise<void> {
    this.requireConnection();
    validateTopicString(filter);
    await this.withDeadline(this.client.subscribeAsync(filter, { qos: 0 }));
  }

  onMessage(handler: MessageHandler): () => void {
    const listener = async (topic: string, payload: Buffer, packet: IPublishPacket) => {
      if (this.stopping) return;
      try {
        await handler(topic, payload, packet.retain === true);
      } catch {
        this.logger.error('MQTT message handler failed');
      }
    };
    this.client.on('message', listener);
    return () => { this.client.off('message', listener); };
  }

  onConnectionChange(handler: (connected: boolean) => void): () => void {
    const notify = () => { handler(this.connected); };
    this.client.on('connect', notify);
    this.client.on('close', notify);
    notify();
    return () => {
      this.client.off('connect', notify);
      this.client.off('close', notify);
    };
  }

  async onModuleDestroy(): Promise<void> {
    const connected = this.connected;
    this.stopping = true;
    // A socket can emit close after endAsync resolves while it is still connecting.
    this.client.options.reconnectPeriod = 0;
    try {
      await this.withDeadline(this.client.endAsync(!connected), 2_000);
    } catch {
      this.logger.warn('MQTT shutdown did not complete normally');
    }
  }

  private requireConnection(): void {
    if (!this.connected) throw new Error('MQTT broker is not connected');
  }

  private async withDeadline(operation: Promise<unknown>, timeoutMs = 5_000): Promise<void> {
    const stream = this.client.stream;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        // Close the stalled connection so MQTT.js can recover on a new socket.
        stream.destroy();
        reject(new Error('MQTT operation timed out'));
      }, timeoutMs);
    });
    try {
      await Promise.race([operation, deadline]);
    } finally {
      clearTimeout(timeout);
    }
  }
}

function validateTopicString(topic: string): void {
  if (!topic || topic.includes('\0') || /[\uD800-\uDFFF]/u.test(topic) || Buffer.byteLength(topic) > 65_535) {
    throw new Error('Invalid MQTT topic');
  }
}
