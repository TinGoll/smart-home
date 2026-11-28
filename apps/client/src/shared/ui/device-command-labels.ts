import type { DeviceCommandOutcome, SwitchState } from '@smart-home/shared';

export const deviceCommandLabels: Record<DeviceCommandOutcome, string> = {
  accepted: 'Команда отправлена в MQTT',
  'already-reported': 'Нужное состояние уже было известно',
  unavailable: 'Устройство или связь недоступны',
  busy: 'Уже выполняется другая команда',
  'invalid-device': 'Устройство отсутствует или действие недоступно',
  failed: 'Команду отправить не удалось',
};

export const powerActionLabels: Record<SwitchState, string> = { ON: 'Включить', OFF: 'Выключить' };
