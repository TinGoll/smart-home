import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { ForbiddenException, GoneException, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type {
  AssistantActionResult, AssistantDecision, AssistantOperatorSession, AssistantPowerProposal, DevicePowerAction, DeviceView, SwitchState,
} from '@smart-home/shared';
import { isDeviceId } from '../devices/device';
import { DevicesService, type PowerActionDispatch } from '../devices/devices.service';
import { readProfileName } from './papsel';

interface PendingAction {
  id: string;
  action: DevicePowerAction;
  device: string;
  expiresAt: number;
}

interface OperatorSession {
  expiresAt: number;
  pending?: PendingAction;
}

const sessionLifetimeMs = 15 * 60_000;
const confirmationLifetimeMs = 60_000;
const maxSessions = 16;
const maxAllowedDevices = 256;

export type AssistantAuthorization = string | symbol | undefined;
type AssistantDecisionResult = { device: string } & (PowerActionDispatch | { outcome: 'cancelled' });

@Injectable()
export class AssistantControlService {
  private readonly sessions = new Map<string, OperatorSession>();
  private linkedOperator: { key: symbol; session: OperatorSession } | undefined;
  private readonly operatorToken: Buffer | undefined;
  private readonly webProfileName: string | undefined;
  private readonly allowedDevices: ReadonlySet<string>;
  readonly directControl: boolean;

  constructor(private readonly devices: DevicesService) {
    const token = process.env.ASSISTANT_OPERATOR_TOKEN;
    this.webProfileName = readProfileName(process.env.ASSISTANT_OPERATOR_NAME);
    const deviceList = process.env.ASSISTANT_CONTROL_DEVICE_IDS;
    const ids = deviceList?.split(',').map((id) => id.trim().toLowerCase()) ?? [];
    const validDeviceList = ids.length > 0 && ids.length <= maxAllowedDevices && ids.every(isDeviceId);
    this.allowedDevices = new Set(validDeviceList ? ids : []);
    const directControl = process.env.ASSISTANT_DIRECT_CONTROL;
    const logger = new Logger(AssistantControlService.name);
    if (directControl !== undefined && directControl !== 'true' && directControl !== 'false') {
      logger.warn('ASSISTANT_DIRECT_CONTROL must be true or false. Direct assistant control is disabled.');
    }
    this.directControl = directControl === 'true' && validDeviceList;
    if (isOperatorToken(token) && validDeviceList) {
      this.operatorToken = Buffer.from(token, 'hex');
    } else if (token || (!this.directControl && (deviceList || directControl === 'true'))) {
      logger.warn('Operator access or assistant control is disabled because its configuration is invalid');
    }
  }

  get enabled(): boolean {
    return this.operatorToken !== undefined;
  }

  login(token: string): AssistantOperatorSession {
    if (!this.operatorToken) throw new ForbiddenException('Assistant control is disabled');
    if (!isOperatorToken(token) || !timingSafeEqual(this.operatorToken, Buffer.from(token, 'hex'))) {
      throw new UnauthorizedException('Invalid operator token');
    }

    const now = Date.now();
    for (const [key, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(key);
    }
    if (this.sessions.size >= maxSessions) throw new ServiceUnavailableException('Too many operator sessions');

    const sessionToken = randomBytes(32).toString('hex');
    const expiresAt = now + sessionLifetimeMs;
    this.sessions.set(sessionToken, { expiresAt });
    return { token: sessionToken, expiresAt: new Date(expiresAt).toISOString() };
  }

  logout(authorization: string | undefined): void {
    const token = readBearer(authorization);
    if (token) this.sessions.delete(token);
  }

  webOperatorExpiresAt(authorization: string | undefined): number | undefined {
    return this.findSession(authorization)?.expiresAt;
  }

  openLinkedOperator(): symbol {
    const key = Symbol();
    this.linkedOperator = { key, session: { expiresAt: Infinity } };
    return key;
  }

  closeLinkedOperator(key: symbol): void {
    if (this.linkedOperator?.key === key) this.linkedOperator = undefined;
  }

  isOperator(authorization: AssistantAuthorization): boolean {
    return this.findSession(authorization) !== undefined;
  }

  canRequestPower(authorization: AssistantAuthorization): boolean {
    return (this.directControl && typeof authorization !== 'symbol') || this.isOperator(authorization);
  }

  profileName(authorization: AssistantAuthorization, linkedFirstName?: unknown): string | undefined {
    if (!this.findSession(authorization)) return;
    return typeof authorization === 'symbol' ? readProfileName(linkedFirstName) : this.webProfileName;
  }

  canControl(device: DeviceView, value: SwitchState): boolean {
    return this.allowsDevice(device.id) && (device.kind === 'light' || device.kind === 'switch')
      && device.capabilities.some((capability) =>
        capability.property === 'state' && capability.reported && capability.writable && capability.values.includes(value));
  }

  allowsDevice(id: string): boolean {
    return this.allowedDevices.has(id);
  }

  async dispatchDirectPower(authorization: AssistantAuthorization, action: DevicePowerAction): Promise<PowerActionDispatch | undefined> {
    if (!this.directControl || !this.canRequestPower(authorization)) return;
    return this.dispatchAllowedPower(action);
  }

  propose(authorization: AssistantAuthorization, action: DevicePowerAction, label: string): AssistantPowerProposal | undefined {
    const session = this.findSession(authorization);
    if (!session) return;

    const id = randomUUID();
    const expiresAt = Math.min(Date.now() + confirmationLifetimeMs, session.expiresAt);
    session.pending = { id, action, device: label, expiresAt };
    return { id, device: label, value: action.value, expiresAt: new Date(expiresAt).toISOString() };
  }

  async decide(authorization: AssistantAuthorization, id: string, decision: AssistantDecision): Promise<AssistantActionResult> {
    const { outcome } = await this.decideWithReport(authorization, id, decision);
    return { outcome };
  }

  async decideWithReport(
    authorization: AssistantAuthorization, id: string, decision: AssistantDecision,
  ): Promise<AssistantDecisionResult> {
    const session = this.findSession(authorization);
    if (!session) throw new UnauthorizedException('Operator session required');

    const pending = session.pending;
    if (!pending || pending.id !== id) throw new GoneException('Confirmation unavailable');
    session.pending = undefined;
    if (pending.expiresAt <= Date.now()) throw new GoneException('Confirmation unavailable');
    if (decision === 'cancel') return { device: pending.device, outcome: 'cancelled' };

    return { device: pending.device, ...await this.dispatchAllowedPower(pending.action) };
  }

  private async dispatchAllowedPower(action: DevicePowerAction): Promise<PowerActionDispatch> {
    const device = this.devices.snapshot().devices.find(({ id: deviceId }) => deviceId === action.deviceId);
    if (!device || !this.canControl(device, action.value)) return { outcome: 'invalid-device' };
    return this.devices.dispatchPowerActionWithReport(action);
  }

  private findSession(authorization: AssistantAuthorization): OperatorSession | undefined {
    if (typeof authorization === 'symbol') {
      return this.enabled && this.linkedOperator?.key === authorization ? this.linkedOperator.session : undefined;
    }
    const token = readBearer(authorization);
    if (!token) return;
    const session = this.sessions.get(token);
    if (session && session.expiresAt <= Date.now()) {
      this.sessions.delete(token);
      return;
    }
    return session;
  }
}

export function isOperatorToken(value: unknown): value is string {
  return typeof value === 'string' && value.length === 64 && /^[0-9a-f]+$/u.test(value);
}

function readBearer(authorization: string | undefined): string | undefined {
  const token = /^Bearer (.+)$/i.exec(authorization ?? '')?.[1];
  return isOperatorToken(token) ? token : undefined;
}
