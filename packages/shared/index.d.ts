export type SwitchState = 'ON' | 'OFF';
export type DeviceAvailability = 'online' | 'offline' | 'unknown';

export type DeviceCapability = {
  property: 'state';
  type: 'binary';
  reported: boolean;
  writable: boolean;
  values: readonly SwitchState[];
} | {
  property: 'temperature';
  type: 'numeric';
  reported: true;
  writable: false;
  unit: '°C';
};

export interface DeviceDefinition {
  id: string;
  friendlyName: string;
  kind: 'light' | 'switch' | 'sensor' | 'unknown';
  model: string | null;
  capabilities: readonly DeviceCapability[];
}

export interface ReportedState {
  state?: SwitchState;
  temperature?: number;
}

export interface SetDeviceCommand {
  property: 'state';
  value: SwitchState;
}

export interface DeviceView extends DeviceDefinition {
  availability: DeviceAvailability;
  reportedState: ReportedState;
  pendingCommand: (SetDeviceCommand & { expiresAt: string }) | null;
}

export interface CommandReceipt extends SetDeviceCommand {
  deviceId: string;
  status: 'accepted' | 'already-reported';
}

export interface DevicePowerAction {
  deviceId: string;
  value: SwitchState;
}

export type DeviceCommandOutcome = CommandReceipt['status'] | 'unavailable' | 'busy' | 'invalid-device' | 'failed';

export interface DevicesSnapshot {
  revision: number;
  devices: DeviceView[];
}

export interface DevicesUpdate {
  type: 'devices.changed';
  revision: number;
  upserts: DeviceView[];
  removedIds: string[];
}

export interface Room {
  id: string;
  name: string;
}

export interface DevicePreferences {
  displayName: string | null;
  roomId: string | null;
}

export interface DashboardPreferences {
  showOfflineDevices: boolean;
}

export interface HomeSettings {
  rooms: Room[];
  devicePreferences: (DevicePreferences & { deviceId: string })[];
  dashboard: DashboardPreferences;
}

export type AutomationTrigger =
  | { kind: 'temperature'; deviceId: string; comparison: 'above' | 'below'; threshold: number }
  | { kind: 'daily'; time: string };

export interface AutomationDraft {
  name: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  action: DevicePowerAction;
}

export interface AutomationRule extends AutomationDraft {
  id: string;
}

export type AutomationOutcome = DeviceCommandOutcome;

export interface AutomationRun {
  id: number;
  ruleId: string;
  ruleName: string;
  occurredAt: string;
  outcome: AutomationOutcome;
}

export interface AutomationsView {
  rules: AutomationRule[];
  runs: AutomationRun[];
  timeZone: string;
}

export interface SceneDraft {
  name: string;
  actions: DevicePowerAction[];
}

export interface Scene extends SceneDraft {
  id: string;
}

export interface SceneActionResult extends DevicePowerAction {
  outcome: DeviceCommandOutcome;
}

export interface SceneRun {
  sceneId: string;
  sceneName: string;
  results: SceneActionResult[];
}

export type HistoryRange = 'hour' | 'day' | 'week';

export interface TemperatureSensor {
  id: string;
  friendlyName: string;
}

export interface TemperaturePoint {
  recordedAt: number;
  celsius: number;
}

export interface TemperatureHistory {
  sensors: TemperatureSensor[];
  deviceId: string | null;
  from: number;
  to: number;
  intervalMs: number;
  points: TemperaturePoint[];
}

export interface MonitoringStatus {
  api: 'online';
  mqtt: 'online' | 'offline';
  zigbee: DeviceAvailability;
  sqlite: 'online' | 'offline';
  knownDevices: number;
  onlineDevices: number;
  checkedAt: number;
}

export interface AssistantHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantMessage {
  message: string;
  history?: AssistantHistoryMessage[];
}

export interface AssistantReply {
  reply: string;
  requiresOperator?: true;
  excludeFromHistory?: true;
  usedSavedPreferences?: true;
  proposal?: AssistantPowerProposal;
}

export interface AssistantOperatorSession {
  token: string;
  expiresAt: string;
}

export interface AssistantPowerProposal {
  id: string;
  device: string;
  value: SwitchState;
  expiresAt: string;
}

export type AssistantDecision = 'confirm' | 'cancel';

export interface AssistantActionResult {
  outcome: DeviceCommandOutcome | 'cancelled';
}

export interface TelegramLinkStatus {
  enabled: boolean;
  linked: boolean;
}

export interface TelegramLinkCode {
  code: string;
  expiresAt: string;
}
