export type SwitchState = 'ON' | 'OFF';

const switchState = {
  type: 'binary',
  name: 'state',
  label: 'State',
  property: 'state',
  access: 0b011,
  value_on: 'ON',
  value_off: 'OFF',
};

export const temperatureSensor = {
  friendly_name: 'sim_temperature',
  ieee_address: '0x0200000000000003',
  network_address: 3,
  type: 'EndDevice',
  power_source: 'Battery',
  model: 'SIM-TEMPERATURE',
  description: 'Simulated temperature sensor',
  initialState: { temperature: 22.5 },
  exposes: [{
    type: 'numeric', name: 'temperature', label: 'Temperature', property: 'temperature',
    access: 0b001, unit: '°C',
  }],
} as const;

export const devices = [
  {
    friendly_name: 'sim_lamp',
    ieee_address: '0x0200000000000001',
    network_address: 1,
    type: 'Router',
    power_source: 'Mains (single phase)',
    model: 'SIM-LAMP',
    description: 'Simulated lamp',
    initialState: { state: 'OFF' },
    exposes: [{ type: 'light', features: [switchState] }],
  },
  {
    friendly_name: 'sim_plug',
    ieee_address: '0x0200000000000002',
    network_address: 2,
    type: 'Router',
    power_source: 'Mains (single phase)',
    model: 'SIM-PLUG',
    description: 'Simulated plug',
    initialState: { state: 'OFF' },
    exposes: [{ type: 'switch', features: [switchState] }],
  },
  temperatureSensor,
] as const;

export const deviceList = devices.map((device) => ({
  ieee_address: device.ieee_address,
  friendly_name: device.friendly_name,
  network_address: device.network_address,
  type: device.type,
  power_source: device.power_source,
  supported: true,
  disabled: false,
  model_id: device.model,
  interview_state: 'SUCCESSFUL',
  definition: {
    source: 'external',
    model: device.model,
    vendor: 'Smart Home',
    description: device.description,
    options: [],
    exposes: device.exposes,
  },
}));

export function readSetCommand(payload: string | Buffer): SwitchState | undefined {
  if (Buffer.byteLength(payload) > 256) return;
  let command: unknown;
  try {
    command = JSON.parse(payload.toString());
  } catch {
    return;
  }
  if (typeof command !== 'object' || command === null || Array.isArray(command) ||
      !('state' in command) || Object.keys(command).length !== 1) return;
  if (command.state === 'ON' || command.state === 'OFF') return command.state;
}
