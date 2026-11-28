import { Inject, Injectable } from '@nestjs/common';
import type { AssistantReply, DeviceView } from '@smart-home/shared';
import { DevicesService } from '../devices/devices.service';
import { HomeSettingsService } from '../home-settings/home-settings.service';
import { ASSISTANT_PROVIDER, normalizeAssistantText, type AssistantProvider } from './assistant-provider';

const temperatureFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const deviceKinds = new Map<string, DeviceView['kind']>([
  ['лампа', 'light'], ['лампы', 'light'], ['свет', 'light'],
  ['розетка', 'switch'], ['розетки', 'switch'],
  ['датчик', 'sensor'], ['датчика', 'sensor'], ['датчик температуры', 'sensor'], ['датчика температуры', 'sensor'],
]);

@Injectable()
export class AssistantService {
  constructor(
    @Inject(ASSISTANT_PROVIDER) private readonly provider: AssistantProvider,
    private readonly devices: DevicesService,
    private readonly homeSettings: HomeSettingsService,
  ) {}

  async reply(message: string): Promise<AssistantReply> {
    const intent = await this.provider.interpret(message);
    if (intent.kind === 'unsupported') {
      return { reply: 'Я могу подсказать температуру и состояние питания. Попробуйте «Какая температура?» или «Лампа включена?».' };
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

    const query = normalizeAssistantText(intent.query);
    const exactMatches = query ? candidates.filter(({ device, name }) => matchesName(device, name, query)) : [];
    const qualifier = /^(?:(.+?) )?(?:в|на) (.+)$/u.exec(query);
    const target = (qualifier ? qualifier[1] ?? '' : query).replace(/^у /u, '');
    const roomQuery = qualifier?.[2];
    const matches = exactMatches.length > 0 ? exactMatches : candidates.filter(({ device, name, room }) =>
      (!roomQuery || matchesRoom(room, roomQuery))
      && (!target || device.kind === deviceKinds.get(target) || matchesName(device, name, target)));

    const [match] = matches;
    if (!match) {
      return { reply: 'Не нашлось подходящего устройства. Проверьте его название или комнату на «Обзоре».' };
    }
    if (matches.length > 1) {
      return { reply: 'Подходит несколько устройств. Задайте вопрос с точным названием устройства или добавьте комнату.' };
    }

    const { device, name, room } = match;
    const label = room ? `«${name}» (${room})` : `«${name}»`;
    if (device.availability === 'offline') return { reply: `${label} — устройство не в сети.` };
    if (device.availability === 'unknown') return { reply: `${label} — доступность пока неизвестна.` };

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

function matchesName(device: DeviceView, name: string, target: string): boolean {
  return normalizeAssistantText(name) === target || normalizeAssistantText(device.friendlyName) === target;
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
