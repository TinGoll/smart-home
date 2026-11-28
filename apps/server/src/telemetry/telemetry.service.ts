import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import type { HistoryRange, TemperatureHistory, TemperaturePoint, TemperatureSensor } from '@smart-home/shared';
import { DataSource, LessThan } from 'typeorm';
import { DevicesService, type TemperatureReport } from '../devices/devices.service';
import type { TelemetryQuery } from './telemetry-query.pipe';
import { temperatureSampleEntity } from './temperature-sample.entity';

const sampleIntervalMs = 15_000;
const hourMs = 60 * 60_000;
const retentionMs = 7 * 24 * hourMs;
const maxPendingWrites = 16;
const ranges: Record<HistoryRange, { durationMs: number; intervalMs: number }> = {
  hour: { durationMs: hourMs, intervalMs: sampleIntervalMs },
  day: { durationMs: 24 * hourMs, intervalMs: 5 * 60_000 },
  week: { durationMs: retentionMs, intervalMs: 30 * 60_000 },
};

@Injectable()
export class TelemetryService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TelemetryService.name);
  private readonly attemptedAt = new Map<string, number>();
  private readonly pending = new Set<Promise<void>>();
  private stopWatching?: () => void;
  private timer?: ReturnType<typeof setInterval>;
  private pruning?: Promise<void>;

  constructor(private readonly database: DataSource, private readonly devices: DevicesService) {}

  onApplicationBootstrap(): void {
    const stopReports = this.devices.onTemperatureReport((report) => this.record(report));
    const stopDevices = this.devices.onChange(({ removedIds }) => {
      for (const id of removedIds) this.attemptedAt.delete(id);
    });
    this.stopWatching = () => { stopReports(); stopDevices(); };
    this.purgeExpired();
    this.timer = setInterval(() => this.purgeExpired(), hourMs);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopWatching?.();
    clearInterval(this.timer);
    await Promise.all([this.pruning, ...this.pending]);
  }

  async read(query: TelemetryQuery): Promise<TemperatureHistory> {
    const to = Date.now();
    const { durationMs, intervalMs } = ranges[query.range];
    const from = to - durationMs;
    const sensors = await this.listSensors(to);
    const deviceId = query.deviceId ?? sensors[0]?.id ?? null;
    const points = deviceId ? await this.readPoints(deviceId, from, to, intervalMs) : [];
    return { sensors, deviceId, from, to, intervalMs, points };
  }

  private record({ deviceId, friendlyName, value }: TemperatureReport): void {
    const now = Date.now();
    const previous = this.attemptedAt.get(deviceId);
    if (this.pending.size >= maxPendingWrites || (previous !== undefined && now >= previous && now - previous < sampleIntervalMs)) {
      return;
    }
    this.attemptedAt.set(deviceId, now);
    // A single statement also enforces the sample rate after a process restart.
    const write = this.database.query(
      `INSERT INTO "temperature_samples" ("device_id", "friendly_name", "recorded_at", "celsius")
       SELECT ?, ?, ?, ? WHERE NOT EXISTS (
         SELECT 1 FROM "temperature_samples" WHERE "device_id" = ? AND "recorded_at" > ? AND "recorded_at" <= ?
       )`,
      [deviceId, friendlyName, now, value, deviceId, now - sampleIntervalMs, now],
    ).then(() => {}).catch(() => {
      this.logger.warn('Could not store a temperature sample');
    }).finally(() => { this.pending.delete(write); });
    this.pending.add(write);
  }

  private purgeExpired(): void {
    if (this.pruning) return;
    const cutoff = Date.now() - retentionMs;
    this.pruning = this.database.getRepository(temperatureSampleEntity).delete({ recordedAt: LessThan(cutoff) })
      .then(() => {}).catch(() => {
        this.logger.warn('Could not purge expired temperature samples');
      }).finally(() => { this.pruning = undefined; });
  }

  private async listSensors(now: number): Promise<TemperatureSensor[]> {
    const repository = this.database.getRepository(temperatureSampleEntity);
    const latest = repository.createQueryBuilder('entry').select('MAX(entry.id)')
      .where('entry.recordedAt BETWEEN :cutoff AND :now', { cutoff: now - retentionMs, now })
      .groupBy('entry.deviceId').orderBy('MAX(entry.id)', 'DESC').limit(256);
    const saved = await repository.createQueryBuilder('sample')
      .select('sample.deviceId', 'id').addSelect('sample.friendlyName', 'friendlyName')
      .where(`sample.id IN (${latest.getQuery()})`, latest.getParameters()).getRawMany<TemperatureSensor>();
    const sources = new Map(saved.map((source) => [source.id, source]));
    for (const device of this.devices.snapshot().devices) {
      if (device.capabilities.some(({ property }) => property === 'temperature')) {
        sources.set(device.id, { id: device.id, friendlyName: device.friendlyName });
      }
    }
    return [...sources.values()].sort((left, right) =>
      left.friendlyName.localeCompare(right.friendlyName, 'ru') || left.id.localeCompare(right.id));
  }

  private readPoints(deviceId: string, from: number, to: number, intervalMs: number): Promise<TemperaturePoint[]> {
    const repository = this.database.getRepository(temperatureSampleEntity);
    const buckets = repository.createQueryBuilder('entry').select('MAX(entry.id)')
      .where('entry.deviceId = :deviceId AND entry.recordedAt BETWEEN :from AND :to', { deviceId, from, to })
      .groupBy('CAST(entry.recordedAt / :intervalMs AS INTEGER)').setParameter('intervalMs', intervalMs);
    return repository.createQueryBuilder('sample').select('sample.recordedAt', 'recordedAt').addSelect('sample.celsius', 'celsius')
      .where(`sample.id IN (${buckets.getQuery()})`, buckets.getParameters())
      .orderBy('sample.recordedAt', 'ASC').getRawMany<TemperaturePoint>();
  }
}
