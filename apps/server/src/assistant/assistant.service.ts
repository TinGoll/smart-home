import { Inject, Injectable } from '@nestjs/common';
import type { AssistantHistoryMessage, AssistantReply, DeviceView } from '@smart-home/shared';
import { DevicesService } from '../devices/devices.service';
import { HomeSettingsService } from '../home-settings/home-settings.service';
import { AssistantControlService, type AssistantAuthorization } from './assistant-control.service';
import { ASSISTANT_PROVIDER, normalizeAssistantText, readLocalStatusQuestion, type AssistantIntent, type AssistantProvider } from './assistant-provider';

const temperatureFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const deviceKinds = new Map<string, DeviceView['kind']>([
  ['лампа', 'light'], ['лампы', 'light'], ['лампу', 'light'], ['свет', 'light'],
  ['розетка', 'switch'], ['розетки', 'switch'], ['розетку', 'switch'],
  ['датчик', 'sensor'], ['датчика', 'sensor'], ['датчик температуры', 'sensor'], ['датчика температуры', 'sensor'],
]);
const operatorRequired: AssistantReply = {
  reply: 'Для управления войдите как оператор и отправьте команду ещё раз.',
  requiresOperator: true,
};
const clarification: AssistantReply = {
  reply: 'Уточните, что вы хотите узнать или сделать. Для устройства укажите его название или комнату.',
};
const noDevice: AssistantReply = { reply: 'Не нашлось подходящего устройства. Проверьте его название или комнату на «Обзоре».' };

@Injectable()
export class AssistantService {
  constructor(
    @Inject(ASSISTANT_PROVIDER) private readonly provider: AssistantProvider,
    private readonly devices: DevicesService,
    private readonly homeSettings: HomeSettingsService,
    private readonly control: AssistantControlService,
  ) {}

  async reply(
    message: string, authorization?: AssistantAuthorization, history?: readonly AssistantHistoryMessage[],
  ): Promise<AssistantReply> {
    const local = readLocalStatusQuestion(normalizeAssistantText(message));
    if (local) {
      const reply = await this.deviceReply(local);
      if (reply) return reply;
    }

    const intent = await this.provider.interpret(message, history);
    if (intent.kind === 'chat') return { reply: intent.text };
    if (intent.kind === 'clarification') return clarification;
    if (intent.kind === 'unsupported') {
      return { reply: 'Я могу подсказать температуру и состояние питания. Попробуйте «Какая температура?» или «Лампа включена?».' };
    }
    if (local && intent.kind === local.kind && intent.query === local.query) return noDevice;
    return await this.deviceReply(intent, authorization) ?? noDevice;
  }

  private async deviceReply(
    intent: Extract<AssistantIntent, { query: string }>, authorization?: AssistantAuthorization,
  ): Promise<AssistantReply | undefined> {
    if (intent.kind === 'set-power') {
      if (!this.control.enabled) return { reply: 'Управление через ассистента отключено.' };
      if (!this.control.isOperator(authorization)) return operatorRequired;
    }

    const { rooms, devicePreferences } = await this.homeSettings.read();
    const preferencesByDevice = new Map(devicePreferences.map((preferences) => [preferences.deviceId, preferences]));
    const roomNames = new Map(rooms.map((room) => [room.id, room.name]));
    const property = intent.kind === 'temperature' ? 'temperature' : 'state';
    const candidates = this.devices.snapshot().devices
      .filter((device) => device.capabilities.some((capability) => capability.property === property && capability.reported))
      .map((device) => {
        const preferences = preferencesByDevice.get(device.id);
        const name = preferences?.displayName ?? device.friendlyName;
        const room = preferences?.roomId ? roomNames.get(preferences.roomId) : undefined;
        return { device, name, room };
      });

    const command = intent.kind === 'set-power';
    const query = normalizeAssistantText(intent.query);
    const exactMatches = query ? candidates.filter(({ device, name }) => matchesName(device, name, query, command)) : [];
    const qualifier = /^(?:(.+?) )?(?:в|на) (.+)$/u.exec(query);
    const target = (qualifier ? qualifier[1] ?? '' : query).replace(/^у /u, '');
    const roomQuery = qualifier?.[2];
    if (command && !target && exactMatches.length === 0) {
      return { reply: 'Укажите, какое устройство нужно переключить.' };
    }
    const contextualMatches = candidates.filter(({ device, name, room }) =>
      (!roomQuery || matchesRoom(room, roomQuery))
      && (!target || device.kind === deviceKinds.get(target) || matchesName(device, name, target, command)));
    const matches = command ? [...new Set([...exactMatches, ...contextualMatches])]
      : exactMatches.length > 0 ? exactMatches : contextualMatches;

    const [match] = matches;
    if (!match) {
      const namedRoom = roomQuery && rooms.some((room) => matchesRoom(room.name, roomQuery));
      if (!query || deviceKinds.has(target) || namedRoom) return noDevice;
      return undefined;
    }
    if (matches.length > 1) {
      return { reply: 'Подходит несколько устройств. Уточните название устройства или добавьте комнату.' };
    }

    const { device, name, room } = match;
    const label = room ? `«${name}» (${room})` : `«${name}»`;
    if (intent.kind === 'set-power' && !this.control.canControl(device, intent.value)) {
      return { reply: `${label} — управление этим устройством через ассистента недоступно.` };
    }
    if (device.availability === 'offline') return { reply: `${label} — устройство не в сети.` };
    if (device.availability === 'unknown') return { reply: `${label} — доступность пока неизвестна.` };

    if (intent.kind === 'set-power') {
      const proposal = this.control.propose(authorization, { deviceId: device.id, value: intent.value }, label);
      return proposal ? { reply: 'Проверьте устройство и подтвердите действие.', proposal } : operatorRequired;
    }

    const { state, temperature } = device.reportedState;
    if (intent.kind === 'temperature' && temperature !== undefined) {
      return { reply: `${label} — ${temperatureFormat.format(temperature)} °C.` };
    }
    if (intent.kind === 'power' && state !== undefined) {
      return { reply: `${label} — питание ${state === 'ON' ? 'включено' : 'выключено'}.` };
    }
    return { reply: `${label} — показаний пока нет.` };
  }
}

function matchesName(device: DeviceView, name: string, target: string, command: boolean): boolean {
  const normalized = normalizeAssistantText(name);
  return normalized === target || normalizeAssistantText(device.friendlyName) === target
    || (command && normalized.split(' ').map(accusativeNameWord).join(' ') === target);
}

function accusativeNameWord(word: string): string {
  if (word.endsWith('ая')) return word.slice(0, -2) + 'ую';
  if (word.endsWith('яя')) return word.slice(0, -2) + 'юю';
  if (word.endsWith('а')) return word.slice(0, -1) + 'у';
  if (word.endsWith('я')) return word.slice(0, -1) + 'ю';
  return word;
}

function matchesRoom(name: string | undefined, query: string): boolean {
  if (!name) return false;
  const normalized = normalizeAssistantText(name);
  return normalized === query || normalized.split(' ').map(prepositionalRoomWord).join(' ') === query;
}

function prepositionalRoomWord(word: string): string {
  if (word.endsWith('ая')) return word.slice(0, -2) + 'ой';
  if (word.endsWith('яя')) return word.slice(0, -2) + 'ей';
  if (/[аяьй]$/u.test(word)) return word.slice(0, -1) + 'е';
  if (/[бвгджзклмнпрстфхцчшщ]$/u.test(word)) return word + 'е';
  return word;
}
