import { isDeviceId, isSwitchState, type DeviceCapability, type DeviceDefinition, type ReportedState } from '../devices/device';

export const baseTopic = 'zigbee2mqtt';
const topicPrefix = `${baseTopic}/`;
const availabilitySuffix = '/availability';
const maxDevices = 256;

export type ZigbeeAvailability = 'online' | 'offline';
export type ZigbeeEvent = { type: 'connection'; connected: boolean }
  | { type: 'catalog'; devices: DeviceDefinition[] }
  | { type: 'bridge'; availability: ZigbeeAvailability }
  | { type: 'availability'; friendlyName: string; availability: ZigbeeAvailability }
  | { type: 'report'; friendlyName: string; report: ReportedState; retained: boolean };

export function readZigbeeMessage(topic: string, payload: Buffer, retained: boolean): ZigbeeEvent | undefined {
  if (!topic.startsWith(topicPrefix)) return;
  const name = topic.slice(topicPrefix.length);
  const catalog = name === 'bridge/devices';
  const bridgeState = name === 'bridge/state';
  if (!catalog && !bridgeState && !isDeviceMessage(name)) return;
  if (payload.length > (catalog ? 1024 * 1024 : 16 * 1024)) return;

  let value: unknown;
  try {
    value = JSON.parse(payload.toString());
  } catch {
    return;
  }
  if (catalog) {
    const devices = readCatalog(value);
    if (devices) return { type: 'catalog', devices };
    return;
  }
  if (!isRecord(value)) return;
  if (bridgeState || name.endsWith(availabilitySuffix)) {
    const availability = value.state;
    if (availability !== 'online' && availability !== 'offline') return;
    if (bridgeState) return { type: 'bridge', availability };
    return { type: 'availability', friendlyName: name.slice(0, -availabilitySuffix.length), availability };
  }

  const report: ReportedState = {};
  if (isSwitchState(value.state)) report.state = value.state;
  if (typeof value.temperature === 'number' && Number.isFinite(value.temperature)) {
    report.temperature = value.temperature;
  }
  if (report.state !== undefined || report.temperature !== undefined) {
    return { type: 'report', friendlyName: name, report, retained };
  }
}

function isDeviceMessage(name: string): boolean {
  if (name.endsWith(availabilitySuffix)) return isFriendlyName(name.slice(0, -availabilitySuffix.length));
  return isFriendlyName(name);
}

function isFriendlyName(name: unknown): name is string {
  return typeof name === 'string' && name.trim().length > 0 && Buffer.byteLength(name) <= 256
    && !name.includes('\0') && !/[+#\uD800-\uDFFF]/u.test(name) && !name.endsWith('/')
    && name !== 'bridge' && !name.startsWith('bridge/')
    && !name.endsWith('/set') && !name.endsWith('/get') && !name.endsWith(availabilitySuffix);
}

function readCatalog(value: unknown): DeviceDefinition[] | undefined {
  if (!Array.isArray(value) || value.length > maxDevices + 1) return;
  const devices: DeviceDefinition[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const row of value) {
    if (!isRecord(row)) return;
    if (row.type === 'Coordinator' || row.supported === false || row.disabled === true) continue;
    if ((row.type !== 'Router' && row.type !== 'EndDevice') || row.supported !== true
        || (row.disabled !== undefined && row.disabled !== false)
        || typeof row.ieee_address !== 'string' || !isDeviceId(row.ieee_address)
        || !isFriendlyName(row.friendly_name) || !isRecord(row.definition)
        || !Array.isArray(row.definition.exposes)) return;

    const id = row.ieee_address.toLowerCase();
    const friendlyName = row.friendly_name;
    if (ids.has(id) || names.has(friendlyName)) return;
    ids.add(id);
    names.add(friendlyName);
    const { kind, capabilities } = readExposes(row.definition.exposes);
    const model = typeof row.definition.model === 'string' && row.definition.model.length <= 128
      ? row.definition.model : null;
    devices.push({ id, friendlyName, kind, model, capabilities });
  }
  return devices.length <= maxDevices ? devices : undefined;
}

function readExposes(exposes: unknown[]): Pick<DeviceDefinition, 'kind' | 'capabilities'> {
  const capabilities = new Map<DeviceCapability['property'], DeviceCapability>();
  let kind: DeviceDefinition['kind'] = 'unknown';
  for (const expose of exposes) {
    if (!isRecord(expose)) continue;
    if (expose.type === 'light' || expose.type === 'switch') {
      if (kind !== 'light') kind = expose.type;
      if (Array.isArray(expose.features)) {
        for (const feature of expose.features) addCapability(capabilities, feature);
      }
    } else {
      addCapability(capabilities, expose);
    }
  }
  if (kind === 'unknown' && capabilities.has('temperature')) kind = 'sensor';
  return { kind, capabilities: [...capabilities.values()] };
}

function addCapability(capabilities: Map<DeviceCapability['property'], DeviceCapability>, expose: unknown): void {
  if (!isRecord(expose) || typeof expose.access !== 'number' || !Number.isInteger(expose.access)
      || expose.access < 1 || expose.access > 7) return;
  const reported = (expose.access & 0b001) !== 0;
  if (expose.type === 'binary' && expose.property === 'state'
      && expose.value_on === 'ON' && expose.value_off === 'OFF' && !capabilities.has('state')) {
    capabilities.set('state', {
      property: 'state', type: 'binary', values: ['ON', 'OFF'],
      reported, writable: reported && (expose.access & 0b010) !== 0,
    });
  } else if (expose.type === 'numeric' && expose.property === 'temperature' && reported) {
    capabilities.set('temperature', { property: 'temperature', type: 'numeric', unit: '°C', reported: true, writable: false });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
