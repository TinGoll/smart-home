import { Inject, Injectable } from '@nestjs/common';
import type { AssistantActionResult, AssistantHistoryMessage, AssistantReply, DeviceView, SwitchState } from '@smart-home/shared';
import { DevicesService } from '../devices/devices.service';
import { HomeSettingsService } from '../home-settings/home-settings.service';
import { AssistantControlService, type AssistantAuthorization } from './assistant-control.service';
import { isCloudHistoryEntry, memoryReplyPrefix, readMemoryCommand } from './assistant-memory-command';
import { AssistantMemoryService } from './assistant-memory.service';
import { ASSISTANT_PROVIDER, normalizeAssistantText, readLocalStatusQuestion, type AssistantIntent, type AssistantProvider } from './assistant-provider';

const temperatureFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const deviceKinds = new Map<string, DeviceView['kind']>([
  ['лампа', 'light'], ['лампы', 'light'], ['лампу', 'light'], ['свет', 'light'],
  ['розетка', 'switch'], ['розетки', 'switch'], ['розетку', 'switch'],
  ['датчик', 'sensor'], ['датчика', 'sensor'], ['датчик температуры', 'sensor'], ['датчика температуры', 'sensor'],
]);
const operatorRequired: AssistantReply = {
  reply: 'Войди как оператор и отправь команду ещё раз.',
  requiresOperator: true,
};
const clarification: AssistantReply = {
  reply: 'Уточни, что хочешь узнать или сделать. Если речь об устройстве, назови его или комнату.',
};
const noDevice: AssistantReply = { reply: 'Не нашлось подходящего устройства. Проверь его название или комнату на «Обзоре».' };

export const assistantActionMessages: Record<AssistantActionResult['outcome'], string> = {
  accepted: 'Команда отправлена. Жду отчёт устройства.',
  'already-reported': 'Последний отчёт устройства уже показывает нужное состояние.',
  unavailable: 'Устройство или связь недоступны.',
  busy: 'Уже выполняется другая команда.',
  'invalid-device': 'Устройство отсутствует или действие недоступно.',
  failed: 'Команду отправить не удалось.',
  cancelled: 'Действие отменено.',
};

export function assistantPowerReportMessage(state: SwitchState | undefined): string {
  if (state === undefined) return 'Устройство не подтвердило переключение.';
  return state === 'ON' ? 'Устройство подтвердило включение.' : 'Устройство подтвердило выключение.';
}

@Injectable()
export class AssistantService {
  constructor(
    @Inject(ASSISTANT_PROVIDER) private readonly provider: AssistantProvider,
    private readonly devices: DevicesService,
    private readonly homeSettings: HomeSettingsService,
    private readonly control: AssistantControlService,
    private readonly memory: AssistantMemoryService,
  ) {}

  async reply(
    message: string, authorization?: AssistantAuthorization, history?: readonly AssistantHistoryMessage[],
    linkedFirstName?: unknown,
  ): Promise<AssistantReply> {
    const memoryCommand = readMemoryCommand(message);
    if (memoryCommand) {
      const reply = this.control.isOperator(authorization) ? await this.memory.reply(memoryCommand) : undefined;
      return reply !== undefined && this.control.isOperator(authorization)
        ? { reply: memoryCommand.kind === 'recall-likes' ? reply : memoryReplyPrefix + reply, excludeFromHistory: true }
        : { ...operatorRequired, reply: memoryReplyPrefix + operatorRequired.reply, excludeFromHistory: true };
    }

    const local = readLocalStatusQuestion(normalizeAssistantText(message));
    if (local) {
      const reply = await this.deviceReply(local, authorization, linkedFirstName);
      if (reply) return reply;
    }

    const wasOperator = this.control.isOperator(authorization);
    const preferences = this.provider.includeSavedPreferences && wasOperator
      ? await this.memory.preferencesFor(message) : undefined;
    const allowAutomaticMemory = wasOperator && this.control.isOperator(authorization);
    const allowedPreferences = allowAutomaticMemory && preferences?.length ? preferences : undefined;
    const intent = await this.provider.interpret(
      message, history?.filter(isCloudHistoryEntry), this.control.profileName(authorization, linkedFirstName), allowedPreferences,
      allowAutomaticMemory,
    );
    if (intent.kind === 'chat') {
      if (allowAutomaticMemory && intent.remember && this.control.isOperator(authorization)) {
        await this.memory.rememberFromConversation(message, intent.remember, () => this.control.isOperator(authorization));
      }
      if (!allowedPreferences) return { reply: intent.text };
      return this.control.isOperator(authorization) ? { reply: intent.text, usedSavedPreferences: true } : operatorRequired;
    }
    if (intent.kind === 'clarification') return clarification;
    if (intent.kind === 'unsupported') {
      return { reply: 'Спроси про температуру или питание. Тут у меня хотя бы есть показания.' };
    }
    if (local && intent.kind === local.kind && intent.query === local.query) return noDevice;
    return await this.deviceReply(intent, authorization, linkedFirstName) ?? noDevice;
  }

  private async deviceReply(
    intent: Extract<AssistantIntent, { query: string }>, authorization: AssistantAuthorization, linkedFirstName: unknown,
  ): Promise<AssistantReply | undefined> {
    if (intent.kind === 'set-power') {
      if (!this.control.enabled && !this.control.directControl) return { reply: 'Управление через ассистента отключено.' };
      if (!this.control.canRequestPower(authorization)) return operatorRequired;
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
      return { reply: 'Назови устройство, которое нужно переключить.' };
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
      return { reply: 'Подходит несколько устройств. Уточни название или добавь комнату.' };
    }

    const { device, name, room } = match;
    const label = room ? `«${name}» (${room})` : `«${name}»`;
    const profileName = this.control.profileName(authorization, linkedFirstName);
    if (intent.kind === 'set-power' && !this.control.canControl(device, intent.value)) {
      return { reply: `${label} — управление этим устройством через ассистента недоступно.` };
    }
    if (device.availability === 'offline') return { reply: `${label} — устройство не в сети.` };
    if (device.availability === 'unknown') return { reply: `${label} — доступность пока неизвестна.` };

    if (intent.kind === 'set-power') {
      const powerAction = { deviceId: device.id, value: intent.value };
      if (this.control.directControl) {
        const result = await this.control.dispatchDirectPower(authorization, powerAction);
        if (!result) return operatorRequired;
        const status = result.outcome === 'accepted'
          ? assistantPowerReportMessage(await result.report)
          : assistantActionMessages[result.outcome];
        return { reply: `${label} — ${status}` };
      }
      const proposal = this.control.propose(authorization, powerAction, label);
      if (!proposal) return operatorRequired;
      const action = proposal.value === 'ON' ? 'Включить' : 'Выключить';
      const address = profileName ? `, ${profileName}` : '';
      return { reply: `${action} ${proposal.device}? Подтверди${address}.`, proposal };
    }

    const reported = profileName ? `${profileName}, вот последний отчёт. ${label}` : label;
    const { state, temperature } = device.reportedState;
    if (intent.kind === 'temperature' && temperature !== undefined) {
      return { reply: `${reported} — ${temperatureFormat.format(temperature)} °C.` };
    }
    if (intent.kind === 'power' && state !== undefined) {
      return { reply: `${reported} — питание ${state === 'ON' ? 'включено' : 'выключено'}.` };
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
