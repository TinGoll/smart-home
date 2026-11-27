import {
  BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException,
  type OnModuleDestroy, type OnModuleInit,
} from '@nestjs/common';
import type { ZigbeeEvent } from '../zigbee/zigbee.messages';
import { ZigbeeService } from '../zigbee/zigbee.service';
import type {
  CommandReceipt, DeviceAvailability, DeviceDefinition, DeviceView, ReportedState, SetDeviceCommand,
} from './device';

interface PendingCommand extends SetDeviceCommand {
  deadline: number;
  publication: Promise<void>;
}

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

@Injectable()
export class DevicesService implements OnModuleInit, OnModuleDestroy {
  private devices = new Map<string, DeviceEntry>();
  private devicesByName = new Map<string, DeviceEntry>();
  private readonly earlyReports = new Map<string, EarlyReports>();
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
  }

  list(): DeviceView[] {
    return Array.from(this.devices.values(), (device) => this.view(device));
  }

  get(id: string): DeviceView {
    return this.view(this.find(id));
  }

  async command(id: string, command: SetDeviceCommand): Promise<CommandReceipt> {
    const device = this.find(id);
    if (!canSetState(device.definition)) throw new BadRequestException('Device state cannot be set');
    const availability = this.availability(device);
    if (availability !== 'online') throw new ServiceUnavailableException(`Device availability is ${availability}`);

    const receipt: CommandReceipt = { deviceId: id, ...command, status: 'accepted' };
    let pending = this.pending(device);
    if (pending && pending.value !== command.value) {
      throw new ConflictException('A different command is pending for this device');
    }
    if (!pending) {
      if (device.reportedState.state === command.value) return { ...receipt, status: 'already-reported' };
      const { friendlyName } = device.definition;
      pending = {
        ...command,
        deadline: Date.now() + commandTimeoutMs,
        publication: Promise.resolve().then(() => this.zigbee.setState(friendlyName, command.value)),
      };
      device.pending = pending;
    }

    try {
      await pending.publication;
    } catch {
      const current = this.devices.get(id);
      if (current?.pending === pending) current.pending = undefined;
      throw new ServiceUnavailableException('Device command could not be published');
    }
    return receipt;
  }

  private find(id: string): DeviceEntry {
    const device = this.devices.get(id);
    if (!device) throw new NotFoundException('Device not found');
    return device;
  }

  private view(device: DeviceEntry): DeviceView {
    const pending = this.pending(device);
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

  private pending(device: DeviceEntry): PendingCommand | undefined {
    if (device.pending && Date.now() >= device.pending.deadline) device.pending = undefined;
    return device.pending;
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
        if (event.availability === 'offline') device.pending = undefined;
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
    for (const device of this.devices.values()) {
      device.availability = 'unknown';
      device.reportedState = {};
      device.pending = undefined;
    }
  }

  private updateBridge(availability: DeviceAvailability): void {
    if (availability === this.bridge) return;
    this.bridge = availability;
    if (availability === 'offline') {
      for (const device of this.devices.values()) {
        device.availability = 'unknown';
        device.pending = undefined;
      }
      for (const reports of this.earlyReports.values()) reports.availability = undefined;
    }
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
        pending: sameName && canSetState(definition) ? previous.pending : undefined,
      };
      byId.set(definition.id, device);
      byName.set(definition.friendlyName, device);
    }
    this.devices = byId;
    this.devicesByName = byName;
    this.hasCatalog = true;
    this.earlyReports.clear();
  }

  private updateReport(device: DeviceEntry, report: ReportedState, retained: boolean): void {
    const supported = supportedReport(device.definition, report);
    if (retained) {
      device.reportedState = { ...supported, ...device.reportedState };
      return;
    }
    device.reportedState = { ...device.reportedState, ...supported };
    if (supported.state !== undefined && this.pending(device)?.value === supported.state) {
      device.pending = undefined;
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

function canSetState(device: DeviceDefinition): boolean {
  return device.capabilities.some((capability) => capability.property === 'state' && capability.writable);
}
