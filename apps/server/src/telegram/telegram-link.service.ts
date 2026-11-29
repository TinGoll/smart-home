import { randomBytes, timingSafeEqual } from 'node:crypto';
import { ConflictException, ForbiddenException, Injectable, UnauthorizedException, type OnModuleInit } from '@nestjs/common';
import type { AssistantHistoryMessage, TelegramLinkCode, TelegramLinkStatus } from '@smart-home/shared';
import { DataSource } from 'typeorm';
import { AssistantControlService } from '../assistant/assistant-control.service';
import { TelegramApi } from './telegram-api';
import { telegramLinkEntity, type TelegramLink } from './telegram-link.entity';

export type TelegramIdentity = Pick<TelegramLink, 'userId' | 'chatId'>;

interface ActiveLink extends TelegramIdentity {
  operator: symbol;
  history: AssistantHistoryMessage[];
}

interface PendingCode {
  code: Buffer;
  expiresAt: number;
  authorization: string | undefined;
}

const linkId = 1;
const codeLifetimeMs = 5 * 60_000;

@Injectable()
export class TelegramLinkService implements OnModuleInit {
  private active: ActiveLink | undefined;
  private pending: PendingCode | undefined;
  private changing = false;

  constructor(
    private readonly database: DataSource,
    private readonly control: AssistantControlService,
    private readonly telegram: TelegramApi,
  ) {}

  async onModuleInit(): Promise<void> {
    const linked = await this.database.getRepository(telegramLinkEntity).findOneBy({ id: linkId });
    if (linked) this.activate(linked);
  }

  get enabled(): boolean {
    return this.telegram.enabled && this.control.enabled;
  }

  status(authorization: string | undefined): TelegramLinkStatus {
    this.requireWebOperator(authorization);
    return { enabled: this.enabled, linked: this.active !== undefined };
  }

  issue(authorization: string | undefined): TelegramLinkCode {
    const operatorExpiresAt = this.requireWebOperator(authorization);
    if (!this.enabled) throw new ForbiddenException('Telegram linking is disabled');
    if (this.changing || this.active) throw new ConflictException('Telegram link already exists or is changing');
    const code = randomBytes(16);
    const expiresAt = Math.min(Date.now() + codeLifetimeMs, operatorExpiresAt);
    this.pending = { code, expiresAt, authorization };
    return { code: code.toString('hex'), expiresAt: new Date(expiresAt).toISOString() };
  }

  async exchange(code: string, identity: TelegramIdentity): Promise<boolean> {
    const pending = this.pending;
    if (!this.enabled || this.changing || this.active || !pending) return false;
    if (pending.expiresAt <= Date.now() || !this.control.isOperator(pending.authorization)) {
      this.pending = undefined;
      return false;
    }
    if (!/^[0-9a-f]{32}$/u.test(code) || !timingSafeEqual(pending.code, Buffer.from(code, 'hex'))) return false;

    this.pending = undefined;
    this.changing = true;
    try {
      await this.database.getRepository(telegramLinkEntity).insert({ id: linkId, ...identity });
      this.activate(identity);
      return true;
    } finally {
      this.changing = false;
    }
  }

  async revoke(authorization: string | undefined): Promise<void> {
    this.requireWebOperator(authorization);
    if (this.changing) throw new ConflictException('Telegram link is changing');
    this.pending = undefined;
    const active = this.active;
    if (!active) return;
    this.changing = true;
    this.control.closeLinkedOperator(active.operator);
    try {
      await this.database.getRepository(telegramLinkEntity).delete(linkId);
      this.active = undefined;
    } catch (error) {
      this.activate(active);
      throw error;
    } finally {
      this.changing = false;
    }
  }

  find({ userId, chatId }: TelegramIdentity): ActiveLink | undefined {
    const active = this.active;
    if (this.enabled && !this.changing && active?.userId === userId && active.chatId === chatId) return active;
  }

  private activate({ userId, chatId }: TelegramIdentity): void {
    this.active = { userId, chatId, operator: this.control.openLinkedOperator(), history: [] };
  }

  private requireWebOperator(authorization: string | undefined): number {
    const expiresAt = this.control.webOperatorExpiresAt(authorization);
    if (expiresAt === undefined) throw new UnauthorizedException('Operator session required');
    return expiresAt;
  }
}
