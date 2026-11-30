import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { isSqliteError } from '../database/sqlite-error';
import { recallMemoryReply, type AssistantMemoryCommand } from './assistant-memory-command';
import { assistantMemoryEntity, type AssistantMemory } from './assistant-memory.entity';
import { normalizeAssistantText } from './assistant-provider';

const ownerId = 'local-operator';
const pageSize = 8;
const maxEntries = 50;
const maxTextLength = 200;
const maxPreferences = 3;
const invalidText = 'Запись должна содержать от 1 до 200 символов текста.';
const favoriteDish = /^(?:(?:мое )?любимое блюдо|из (?:еды|блюд) (?:я )?люблю) /u;
const personalPreference = /^(?:люблю|предпочитаю) |(?:^| )(?:я люблю|мне нрав(?:ится|ятся)|я предпочитаю) /u;
const automaticPreference = /^(?:(?:утром|вечером|днем|зимой|летом|дома|на выходных|по \p{L}+) )?(?:(?:я )?(?:люблю|предпочитаю)|мне нрав(?:ится|ятся)) /u;
const recurringHabit = /(?:^| )(?:обычно|регулярно|как правило|кажд(?:ый|ую|ое|ые) \p{L}+|по (?:будням|выходным|понедельникам|вторникам|средам|четвергам|пятницам|субботам|воскресеньям))(?= |$)/u;
const mealVerb = /(?:^| )(?:завтракаю|обедаю|ужинаю)(?= |$)/u;
const mealTopic = /(?:^| )(?:ед[ауыое]|блюд\p{L}*|поесть|кушать|завтрак\p{L}*|обед\p{L}*|ужин\p{L}*)(?= |$)/u;
const automaticMemoryOptOut = /(?:^| )(?:не (?:\p{L}+ ){0,3}(?:запомина\p{L}*|запомни|сохран\p{L}*|записыва\p{L}*)|без записи в память|между нами|я шучу|это шутка)(?= |$)/u;
const sensitiveTerms = /(?:^| )(?:парол|password|passphrase|токен|token|секрет|secret|пин-код|пин |pin |ключ доступа|api[- ]key|адрес|телефон|номер|паспорт|инн|снилс|банков|кредит|зарплат|диагноз|лекарств|здоровь|аллерги|болезн|психотерап|религи|политическ|сексуал)/u;
const commonWords = new Set([
  'был', 'будет', 'было', 'вот', 'все', 'где', 'для', 'если', 'есть', 'или', 'как', 'какой', 'когда', 'кто', 'куда',
  'меня', 'мне', 'мной', 'могу', 'можно', 'можешь', 'мой', 'наш', 'надо', 'него', 'нее', 'они', 'она',
  'очень', 'почему', 'пожалуйста', 'пока', 'просто', 'про', 'свой', 'себя', 'так', 'такой', 'там', 'тебе', 'тебя',
  'тем', 'тоже', 'только', 'тут', 'уже', 'хочу', 'чем', 'что', 'чтобы', 'это', 'этот', 'еще', 'нравится', 'предпочитаю',
]);

@Injectable()
export class AssistantMemoryService {
  private readonly logger = new Logger(AssistantMemoryService.name);

  constructor(private readonly database: DataSource) {}

  async reply(command: AssistantMemoryCommand): Promise<string> {
    try {
      switch (command.kind) {
        case 'remember': return await this.remember(command.text);
        case 'list': return await this.list(command.page);
        case 'recall-likes': return await this.recallLikes(command.food);
        case 'edit': return await this.edit(command.id, command.text);
        case 'forget': return await this.forget(command.id);
        case 'invalid': return 'Попробуй «Запомни, что…», «Что ты обо мне помнишь?», '
          + '«Исправь запись 7: текст» или «Забудь запись 7».';
      }
    } catch {
      this.logger.warn('Assistant memory command failed');
      return command.kind === 'recall-likes' ? recallMemoryReply.failed : 'Не удалось обратиться к памяти. Попробуй ещё раз.';
    }
  }

  async preferencesFor(message: string): Promise<string[]> {
    const terms = memoryTerms(message);
    if (!terms.size) return [];

    try {
      const entries = await this.recentEntries();
      return entries.map(({ text }) => ({
        text, score: [...memoryTerms(text)].filter((term) => terms.has(term)).length,
      })).filter(({ score }) => score > 0)
        .sort((left, right) => right.score - left.score)
        .slice(0, maxPreferences)
        .map(({ text }) => text);
    } catch {
      this.logger.warn('Assistant memory lookup failed');
      return [];
    }
  }

  async rememberFromConversation(message: string, candidate: string, isOperator: () => boolean): Promise<void> {
    const text = readAutomaticMemoryText(message, candidate);
    if (!text) return;

    try {
      const entries = await this.recentEntries();
      const key = normalizeAssistantText(text);
      if (!entries.some((entry) => normalizeAssistantText(entry.text) === key) && isOperator()) await this.storeMemory(text);
    } catch (error) {
      if (!isSqliteError(error, 'SQLITE_CONSTRAINT_TRIGGER')) this.logger.warn('Automatic assistant memory write failed');
    }
  }

  private recentEntries(): Promise<AssistantMemory[]> {
    return this.database.getRepository(assistantMemoryEntity).find({
      where: { ownerId }, order: { updatedAt: 'DESC', id: 'DESC' }, take: maxEntries,
    });
  }

  private async recallLikes(food: boolean): Promise<string> {
    const entries = await this.recentEntries();
    const matches = entries.flatMap(({ text }) => {
      const phrase = normalizeAssistantText(text);
      const namesDish = favoriteDish.test(phrase);
      const mealHabit = food && recurringHabit.test(phrase) && mealVerb.test(phrase);
      return namesDish || mealHabit || personalPreference.test(phrase) ? [{ text, namesDish, mealHabit }] : [];
    });
    const dishes = food ? matches.filter(({ namesDish }) => namesDish) : [];
    const meals = matches.filter(({ mealHabit }) => mealHabit);
    const candidates = dishes.length ? dishes : meals.length ? meals : matches;
    if (!candidates.length) return recallMemoryReply.empty;

    const remembered = candidates.slice(0, maxPreferences).map(({ text }, index) =>
      recallPreference(text, index === 0 ? recallMemoryReply.lead : 'Ещё ты говорил'));
    if (food && !dishes.length && !meals.length && candidates.length > 1) {
      remembered.push('Чтобы я запомнил любимое блюдо, скажи «Запомни, что моё любимое блюдо — …».');
    }
    return remembered.join(' ');
  }

  private async remember(input: string): Promise<string> {
    const text = readMemoryText(input);
    if (!text) return invalidText;

    try {
      const record = await this.storeMemory(text);
      return `Запомнил. Запись №${record.id} — ${record.text}`;
    } catch (error) {
      if (isSqliteError(error, 'SQLITE_CONSTRAINT_TRIGGER')) {
        return 'Память заполнена. Удали одну из 50 записей и попробуй ещё раз.';
      }
      throw error;
    }
  }

  private async storeMemory(text: string): Promise<Pick<AssistantMemory, 'id' | 'text'>> {
    // The unique key and size trigger make identical inserts safe to repeat at the limit.
    const [record] = await this.database.query<Pick<AssistantMemory, 'id' | 'text'>[]>(`
      INSERT INTO "assistant_memory" ("owner_id", "text", "updated_at") VALUES (?, ?, ?)
      ON CONFLICT ("owner_id", "text") DO UPDATE SET "text" = excluded."text"
      RETURNING "id", "text"
    `, [ownerId, text, Date.now()]);
    if (!record) throw new Error('Assistant memory insert returned no record');
    return record;
  }

  private async list(page: number): Promise<string> {
    const empty = 'На этой странице записей нет.';
    if (page > Math.ceil(maxEntries / pageSize)) return empty;
    const [records, count] = await this.database.getRepository(assistantMemoryEntity).findAndCount({
      where: { ownerId }, order: { id: 'ASC' }, skip: (page - 1) * pageSize, take: pageSize,
    });
    if (!records.length) return page === 1 ? 'Пока ничего не записано.' : empty;

    const lines = records.map(({ id, text }) => `№${id} — ${text}`);
    if (count > page * pageSize) lines.push(`Дальше — «Покажи память, страница ${page + 1}».`);
    return lines.join('\n');
  }

  private async edit(id: number, input: string): Promise<string> {
    const text = readMemoryText(input);
    if (!text) return invalidText;

    try {
      const result = await this.database.getRepository(assistantMemoryEntity).update({ id, ownerId }, { text, updatedAt: Date.now() });
      return result.affected ? `Исправил. Запись №${id} — ${text}` : `Запись №${id} не найдена.`;
    } catch (error) {
      if (isSqliteError(error, 'SQLITE_CONSTRAINT_UNIQUE')) return 'Такая запись уже есть.';
      throw error;
    }
  }

  private async forget(id: number): Promise<string> {
    const result = await this.database.getRepository(assistantMemoryEntity).delete({ id, ownerId });
    return result.affected ? `Забыл запись №${id}.` : `Запись №${id} не найдена.`;
  }
}

function recallPreference(text: string, lead: string): string {
  const phrase = text
    .replace(/^(?:я )?люблю /iu, 'любишь ')
    .replace(/^мне (нравится|нравятся) /iu, 'тебе $1 ')
    .replace(/^(?:я )?предпочитаю /iu, 'предпочитаешь ')
    .replace(/^((?:.* )?)я (обычно )?(завтрака|обеда|ужина)ю /iu, '$1ты $2$3ешь ')
    .replace(/^(?:мо[её] )?любимое блюдо(?=[\s:—-])/iu, 'твоё любимое блюдо')
    .replace(/^из (еды|блюд) (?:я )?люблю /iu, 'из $1 любишь ');
  if (phrase === text) return `${lead}: «${text}».`;
  return `${lead}, что ${phrase}${/[.!?…]$/u.test(phrase) ? '' : '.'}`;
}

function readMemoryText(input: string): string | undefined {
  const text = input.trim().replace(/\s+/gu, ' ');
  return text.length > 0 && text.length <= maxTextLength && !/\p{Cc}/u.test(text) ? text : undefined;
}

function readAutomaticMemoryText(message: string, candidate: string): string | undefined {
  if (automaticMemoryOptOut.test(normalizeAssistantText(message))) return;
  const proposed = readMemoryText(candidate.trim().replace(/[.!…]+$/u, ''));
  if (!proposed || /[@<>={}"«»“”`/\\]|\p{N}{4,}|\p{Cc}/u.test(proposed)) return;
  const sentence = message.match(/[^.!?…]+[.!?…]*/gu)?.find((part) =>
    !part.includes('?') && readMemoryText(part.trimEnd().replace(/[.!…]+$/u, '')) === proposed);
  if (!sentence) return;

  const text = proposed.replace(/^(?:на будущее,? )?(?:имей в виду|учти)[,:]?\s+(?:что\s+)?/iu, '');
  const phrase = normalizeAssistantText(text);
  if (sensitiveTerms.test(phrase) || /(?:^| )(?:сказал[аи]?|говорил[аи]?|написал[аи]?|попросил[аи]?|сегодня|сейчас|в этот раз)(?= |$)/u.test(phrase)) return;
  const habit = recurringHabit.test(phrase) && (/(?:^| )я /u.test(phrase) || mealVerb.test(phrase));
  if (automaticPreference.test(phrase) || favoriteDish.test(phrase) || habit) {
    return text.charAt(0).toLocaleLowerCase('ru-RU') + text.slice(1);
  }
}

function memoryTerms(text: string): Set<string> {
  const phrase = normalizeAssistantText(text);
  const words = phrase.match(/\p{L}{3,}/gu) ?? [];
  const terms = new Set(words.filter((word) => !commonWords.has(word)));
  if (mealTopic.test(phrase)) terms.add('еда');
  return terms;
}
