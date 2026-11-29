import { isDeepStrictEqual } from 'node:util';
import {
  BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException,
  type OnModuleDestroy, type OnModuleInit,
} from '@nestjs/common';
import type { DeviceCommandOutcome, DevicePowerAction, SwitchState } from '@smart-home/shared';
import type { ZigbeeEvent } from '../zigbee/zigbee.messages';
import { ZigbeeService } from '../zigbee/zigbee.service';
import type {
  CommandReceipt, DeviceAvailability, DeviceDefinition, DevicesSnapshot, DevicesUpdate, DeviceView, ReportedState, SetDeviceCommand,
} from './device';

interface PendingCommand extends SetDeviceCommand {
  deadline: number;
  publication: Promise<void>;
  report: Promise<SwitchState | undefined>;
  finishReport: (state?: SwitchState) => void;
}

type CommandDispatch = { status: 'accepted'; report: Promise<SwitchState | undefined> } | { status: 'already-reported' };

export type PowerActionDispatch =
  | { outcome: 'accepted'; report: Promise<SwitchState | undefined> }
  | { outcome: Exclude<DeviceCommandOutcome, 'accepted'> };

interface DeviceEntry {
  definition: DeviceDefinition;
  availability: DeviceAvailability;
  reportedState: ReportedState;
  pending?: PendingCommand;
}

interface EarlyReports {
  availability?: DeviceAvailability;
  reportedState?: ReportedState;
}

const commandTimeoutMs = 10_000;
const maxBufferedDevices = 256;

export interface TemperatureReport {
  deviceId: string;
  friendlyName: string;
  value: number;
}

@Injectable()
export class DevicesService implements OnModuleInit, OnModuleDestroy {
  private devices = new Map<string, DeviceEntry>();
  private devicesByName = new Map<string, DeviceEntry>();
  private readonly earlyReports = new Map<string, EarlyReports>();
  private readonly views = new Map<string, DeviceView>();
  private readonly observers = new Set<(update: DevicesUpdate) => void>();
  private readonly temperatureObservers = new Set<(report: TemperatureReport) => void>();
  private revision = 0;
  private expiryTimer?: ReturnType<typeof setTimeout>;
  private nextDeadline = Infinity;
  private connected = false;
  private bridge: DeviceAvailability = 'offline';
  private hasCatalog = false;
  private stopObserving?: () => void;

  constructor(private readonly zigbee: ZigbeeService) {}

  onModuleInit(): void {
    this.stopObserving = this.zigbee.observe((event) => this.apply(event));
  }

  onModuleDestroy(): void {
    this.stopObserving?.();
    this.updateConnection(false);
    clearTimeout(this.expiryTimer);
  }

  snapshot(): DevicesSnapshot {
    this.expireIfDue();
    return { revision: this.revision, devices: [...this.views.values()] };
  }

  get bridgeAvailability(): DeviceAvailability {
    return this.bridge;
  }

  onChange(observer: (update: DevicesUpdate) => void): () => void {
    this.observers.add(observer);
    return () => { this.observers.delete(observer); };
  }

  onTemperatureReport(observer: (report: TemperatureReport) => void): () => void {
    this.temperatureObservers.add(observer);
    return () => { this.temperatureObservers.delete(observer); };
  }

  get(id: string): DeviceView {
    this.expireIfDue();
    return this.view(this.find(id));
  }

  validatePowerAction({ deviceId, value }: DevicePowerAction): void {
    this.requireWritableDevice(deviceId, value);
  }

  async dispatchPowerAction(action: DevicePowerAction): Promise<DeviceCommandOutcome> {
    return (await this.dispatchPowerActionWithReport(action)).outcome;
  }

  async dispatchPowerActionWithReport({ deviceId, value }: DevicePowerAction): Promise<PowerActionDispatch> {
    try {
      const command = await this.sendCommand(deviceId, { property: 'state', value });
      return command.status === 'accepted' ? { outcome: 'accepted', report: command.report } : { outcome: command.status };
    } catch (error) {
      if (error instanceof ServiceUnavailableException) return { outcome: 'unavailable' };
      if (error instanceof ConflictException) return { outcome: 'busy' };
      if (error instanceof BadRequestException || error instanceof NotFoundException) return { outcome: 'invalid-device' };
      return { outcome: 'failed' };
    }
  }

  async command(id: string, command: SetDeviceCommand): Promise<CommandReceipt> {
    const { status } = await this.sendCommand(id, command);
    return { deviceId: id, ...command, status };
  }

  private async sendCommand(id: string, command: SetDeviceCommand): Promise<CommandDispatch> {
    this.expireIfDue();
    const device = this.requireWritableDevice(id, command.value);
    const availability = this.availability(device);
    if (availability !== 'online') throw new ServiceUnavailableException(`Device availability is ${availability}`);

    let pending = device.pending;
    if (pending && pending.value !== command.value) {
      throw new ConflictException('A different command is pending for this device');
    }
    if (!pending) {
      if (device.reportedState.state === command.value) return { status: 'already-reported' };
      const { friendlyName } = device.definition;
      let finishReport: (state?: SwitchState) => void;
      const report = new Promise<SwitchState | undefined>((resolve) => { finishReport = resolve; });
      pending = {
        ...command,
        deadline: Date.now() + commandTimeoutMs,
        publication: Promise.resolve().then(() => this.zigbee.setState(friendlyName, command.value)),
        report,
        finishReport: (state) => finishReport(state),
      };
      device.pending = pending;
      this.scheduleExpiry(pending.deadline);
      this.publishViews([device]);
    }

    try {
      await pending.publication;
    } catch {
      const current = this.devices.get(id);
      if (current?.pending === pending) {
        this.finishCommand(current);
        this.publishViews([current]);
      }
      throw new ServiceUnavailableException('Device command could not be published');
    }
    return { status: 'accepted', report: pending.report };
  }

  private finishCommand(device: DeviceEntry, state?: SwitchState): void {
    const pending = device.pending;
    device.pending = undefined;
    pending?.finishReport(state);
  }

  private find(id: string): DeviceEntry {
    const device = this.devices.get(id);
    if (!device) throw new NotFoundException('Device not found');
    return device;
  }

  private requireWritableDevice(id: string, value: SwitchState): DeviceEntry {
    const device = this.find(id);
    if (!canSetState(device.definition, value)) throw new BadRequestException('Device state cannot be set');
    return device;
  }

  private view(device: DeviceEntry): DeviceView {
    const pending = device.pending;
    return {
      ...device.definition,
      availability: this.availability(device),
      reportedState: { ...device.reportedState },
      pendingCommand: pending ? {
        property: pending.property, value: pending.value, expiresAt: new Date(pending.deadline).toISOString(),
      } : null,
    };
  }

  private availability(device: DeviceEntry): DeviceAvailability {
    if (this.bridge === 'offline' || device.availability === 'offline') return 'offline';
    if (this.bridge === 'online' && this.hasCatalog) return device.availability;
    return 'unknown';
  }

  private publishViews(devices: Iterable<DeviceEntry>, removedIds: string[] = []): void {
    const upserts: DeviceView[] = [];
    for (const id of removedIds) this.views.delete(id);
    for (const device of devices) {
      const view = this.view(device);
      if (isDeepStrictEqual(view, this.views.get(view.id))) continue;
      this.views.set(view.id, view);
      upserts.push(view);
    }
    if (upserts.length === 0 && removedIds.length === 0) return;
    const update: DevicesUpdate = { type: 'devices.changed', revision: ++this.revision, upserts, removedIds };
    for (const observer of this.observers) observer(update);
  }

  private scheduleExpiry(deadline: number): void {
    if (deadline >= this.nextDeadline) return;
    this.nextDeadline = deadline;
    clearTimeout(this.expiryTimer);
    this.expiryTimer = setTimeout(() => this.expirePending(), Math.max(0, deadline - Date.now()));
  }

  private expireIfDue(): void {
    if (Date.now() >= this.nextDeadline) this.expirePending();
  }

  private expirePending(): void {
    clearTimeout(this.expiryTimer);
    this.nextDeadline = Infinity;
    const now = Date.now();
    const expired: DeviceEntry[] = [];
    let nextDeadline = Infinity;
    for (const device of this.devices.values()) {
      if (!device.pending) continue;
      if (device.pending.deadline <= now) {
        this.finishCommand(device);
        expired.push(device);
      } else {
        nextDeadline = Math.min(nextDeadline, device.pending.deadline);
      }
    }
    this.scheduleExpiry(nextDeadline);
    this.publishViews(expired);
  }

  private apply(event: ZigbeeEvent): void {
    if (event.type === 'connection') {
      this.updateConnection(event.connected);
      return;
    }
    if (!this.connected) return;
    if (event.type === 'catalog') {
      this.updateCatalog(event.devices);
    } else if (event.type === 'bridge') {
      this.updateBridge(event.availability);
    } else if (this.hasCatalog) {
      const device = this.devicesByName.get(event.friendlyName);
      if (!device) return;
      if (event.type === 'report') {
        this.updateReport(device, event.report, event.retained);
      } else {
        device.availability = event.availability;
        if (event.availability === 'offline') this.finishCommand(device);
      }
      this.publishViews([device]);
      if (event.type === 'report' && !event.retained && event.report.temperature !== undefined
          && device.reportedState.temperature === event.report.temperature && this.availability(device) === 'online') {
        const report: TemperatureReport = {
          deviceId: device.definition.id,
          friendlyName: device.definition.friendlyName,
          value: event.report.temperature,
        };
        for (const observer of this.temperatureObservers) observer(report);
      }
    } else {
      this.buffer(event);
    }
  }

  private updateConnection(connected: boolean): void {
    if (connected === this.connected) return;
    this.connected = connected;
    this.bridge = connected ? 'unknown' : 'offline';
    this.hasCatalog = false;
    this.earlyReports.clear();
    clearTimeout(this.expiryTimer);
    this.nextDeadline = Infinity;
    for (const device of this.devices.values()) {
      device.availability = 'unknown';
      device.reportedState = {};
      this.finishCommand(device);
    }
    this.publishViews(this.devices.values());
  }

  private updateBridge(availability: DeviceAvailability): void {
    if (availability === this.bridge) return;
    this.bridge = availability;
    if (availability === 'offline') {
      for (const device of this.devices.values()) {
        device.availability = 'unknown';
        this.finishCommand(device);
      }
      for (const reports of this.earlyReports.values()) reports.availability = undefined;
    }
    this.publishViews(this.devices.values());
  }

  private updateCatalog(definitions: DeviceDefinition[]): void {
    const byId = new Map<string, DeviceEntry>();
    const byName = new Map<string, DeviceEntry>();
    for (const definition of definitions) {
      const previous = this.devices.get(definition.id);
      const sameName = previous?.definition.friendlyName === definition.friendlyName;
      const early = this.earlyReports.get(definition.friendlyName);
      const device: DeviceEntry = {
        definition,
        availability: early?.availability ?? (sameName ? previous.availability : 'unknown'),
        reportedState: supportedReport(definition, early?.reportedState ?? previous?.reportedState ?? {}),
        pending: sameName && previous.pending && canSetState(definition, previous.pending.value) ? previous.pending : undefined,
      };
      byId.set(definition.id, device);
      byName.set(definition.friendlyName, device);
    }
    const removedIds = [...this.devices.keys()].filter((id) => !byId.has(id));
    for (const [id, device] of this.devices) {
      if (device.pending && byId.get(id)?.pending !== device.pending) this.finishCommand(device);
    }
    this.devices = byId;
    this.devicesByName = byName;
    this.hasCatalog = true;
    this.earlyReports.clear();
    this.publishViews(byId.values(), removedIds);
  }

  private updateReport(device: DeviceEntry, report: ReportedState, retained: boolean): void {
    const supported = supportedReport(device.definition, report);
    if (retained) {
      device.reportedState = { ...supported, ...device.reportedState };
      return;
    }
    device.reportedState = { ...device.reportedState, ...supported };
    if (supported.state !== undefined && device.pending?.value === supported.state) {
      const arrivedInTime = Date.now() < device.pending.deadline;
      this.finishCommand(device, arrivedInTime ? supported.state : undefined);
    }
  }

  private buffer(event: Extract<ZigbeeEvent, { type: 'report' | 'availability' }>): void {
    let reports = this.earlyReports.get(event.friendlyName);
    if (!reports) {
      if (this.earlyReports.size >= maxBufferedDevices) return;
      reports = {};
      this.earlyReports.set(event.friendlyName, reports);
    }
    if (event.type === 'report') {
      reports.reportedState = event.retained
        ? { ...event.report, ...reports.reportedState }
        : { ...reports.reportedState, ...event.report };
    } else {
      reports.availability = event.availability;
    }
  }
}

function supportedReport(device: DeviceDefinition, report: ReportedState): ReportedState {
  const supported: ReportedState = {};
  for (const capability of device.capabilities) {
    if (!capability.reported) continue;
    if (capability.property === 'state' && report.state !== undefined) supported.state = report.state;
    if (capability.property === 'temperature' && report.temperature !== undefined) supported.temperature = report.temperature;
  }
  return supported;
}

function canSetState(device: DeviceDefinition, value: SwitchState): boolean {
  return device.capabilities.some((item) => item.property === 'state' && item.writable && item.values.includes(value));
}
