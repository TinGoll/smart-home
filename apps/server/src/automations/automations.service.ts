import { randomUUID } from 'node:crypto';
import {
  BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException,
  type OnApplicationBootstrap, type OnModuleDestroy,
} from '@nestjs/common';
import type { AutomationDraft, AutomationOutcome, AutomationRule, AutomationsView, DevicesUpdate } from '@smart-home/shared';
import { DevicesService, type TemperatureReport } from '../devices/devices.service';
import { AUTOMATION_TIME_ZONE, createScheduleFormatter, crossesThreshold, readScheduleSlot } from './automation-triggers';
import { AutomationsRepository } from './automations.repository';

interface TemperatureReading {
  friendlyName: string;
  value: number;
}

@Injectable()
export class AutomationsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AutomationsService.name);
  private readonly rules = new Map<string, AutomationRule>();
  private readonly temperatures = new Map<string, TemperatureReading>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly formatter: Intl.DateTimeFormat;
  private stopWatching?: () => void;
  private timer?: ReturnType<typeof setInterval>;
  private observedMinute?: string;
  private stopping = false;

  constructor(
    private readonly repository: AutomationsRepository,
    private readonly devices: DevicesService,
    @Inject(AUTOMATION_TIME_ZONE) private readonly timeZone: string,
  ) {
    this.formatter = createScheduleFormatter(timeZone);
  }

  async onApplicationBootstrap(): Promise<void> {
    for (const rule of await this.repository.listRules()) this.rules.set(rule.id, rule);
    const stopDevices = this.devices.onChange((update) => this.resetReadings(update));
    const stopReports = this.devices.onTemperatureReport((report) => this.observeTemperature(report));
    this.stopWatching = () => {
      stopDevices();
      stopReports();
    };
    this.timer = setInterval(() => this.tick(), 1_000);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    clearInterval(this.timer);
    this.stopWatching?.();
    await Promise.all(this.running.values());
  }

  async read(): Promise<AutomationsView> {
    const rules = [...this.rules.values()].sort((left, right) => left.name.localeCompare(right.name, 'ru'));
    return { rules, runs: await this.repository.listRuns(), timeZone: this.timeZone };
  }

  async create(draft: AutomationDraft): Promise<AutomationRule> {
    const target = this.devices.get(draft.action.deviceId);
    if (!target.capabilities.some((item) => item.property === 'state' && item.writable
        && item.values.includes(draft.action.value))) {
      throw new BadRequestException('The selected device cannot perform this action');
    }
    if (draft.trigger.kind === 'temperature') {
      const source = this.devices.get(draft.trigger.deviceId);
      if (!source.capabilities.some((item) => item.property === 'temperature')) {
        throw new BadRequestException('The selected device does not report temperature');
      }
    }
    const rule = { id: randomUUID(), ...draft };
    await this.repository.insert(rule);
    this.rules.set(rule.id, rule);
    return rule;
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    if (!await this.repository.setEnabled(id, enabled)) throw new NotFoundException('Automation not found');
    const rule = this.rules.get(id);
    if (rule) this.rules.set(id, { ...rule, enabled });
  }

  async delete(id: string): Promise<void> {
    if (!await this.repository.delete(id)) throw new NotFoundException('Automation not found');
    this.rules.delete(id);
  }

  private resetReadings({ upserts, removedIds }: DevicesUpdate): void {
    for (const id of removedIds) this.temperatures.delete(id);
    for (const device of upserts) {
      const previous = this.temperatures.get(device.id);
      if (device.availability !== 'online' || device.reportedState.temperature === undefined
          || (previous && previous.friendlyName !== device.friendlyName)) {
        this.temperatures.delete(device.id);
      }
    }
  }

  private observeTemperature({ deviceId, friendlyName, value }: TemperatureReport): void {
    const previous = this.temperatures.get(deviceId);
    this.temperatures.set(deviceId, { value, friendlyName });
    if (!previous || previous.value === value) return;
    for (const rule of this.rules.values()) {
      const { trigger } = rule;
      if (rule.enabled && trigger.kind === 'temperature' && trigger.deviceId === deviceId
          && crossesThreshold(previous.value, value, trigger.comparison, trigger.threshold)) {
        this.dispatch(rule);
      }
    }
  }

  private tick(): void {
    const { date, time } = readScheduleSlot(this.formatter, Date.now());
    const minute = date + 'T' + time;
    if (minute === this.observedMinute) return;
    this.observedMinute = minute;
    for (const rule of this.rules.values()) {
      if (rule.enabled && rule.trigger.kind === 'daily' && rule.trigger.time === time) this.dispatch(rule, date);
    }
  }

  private dispatch(rule: AutomationRule, date?: string): void {
    if (this.stopping || this.running.has(rule.id)) return;
    const run = Promise.resolve().then(async () => {
      if (this.rules.get(rule.id) !== rule || this.stopping) return;
      if (date && !await this.repository.claimDate(rule.id, date)) return;
      if (this.rules.get(rule.id) !== rule || this.stopping) return;
      const outcome = await this.runAction(rule.action);
      await this.repository.record({
        ruleId: rule.id,
        ruleName: rule.name,
        occurredAt: new Date().toISOString(),
        outcome,
      });
    }).catch(() => {
      this.logger.error('Could not dispatch or record an automation run');
    }).finally(() => {
      this.running.delete(rule.id);
    });
    this.running.set(rule.id, run);
  }

  private async runAction(action: AutomationRule['action']): Promise<AutomationOutcome> {
    try {
      const receipt = await this.devices.command(action.deviceId, { property: 'state', value: action.value });
      return receipt.status;
    } catch (error) {
      if (error instanceof ServiceUnavailableException) return 'unavailable';
      if (error instanceof ConflictException) return 'busy';
      if (error instanceof BadRequestException || error instanceof NotFoundException) return 'invalid-device';
      return 'failed';
    }
  }
}
