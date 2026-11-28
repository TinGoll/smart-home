import { ConflictException, Injectable } from '@nestjs/common';
import type { AutomationRule, AutomationRun } from '@smart-home/shared';
import { DataSource } from 'typeorm';
import { isSqliteError } from '../database/sqlite-error';
import { automationEntity, automationRunEntity } from './automations.entities';

@Injectable()
export class AutomationsRepository {
  constructor(private readonly database: DataSource) {}

  async listRules(): Promise<AutomationRule[]> {
    const rows = await this.database.getRepository(automationEntity).find();
    return rows.map(({ id, name, enabled, trigger, action }) => ({ id, name, enabled, trigger, action }));
  }

  listRuns(): Promise<AutomationRun[]> {
    return this.database.getRepository(automationRunEntity).find({ order: { id: 'DESC' }, take: 100 });
  }

  async insert(rule: AutomationRule): Promise<void> {
    try {
      await this.database.getRepository(automationEntity).insert(rule);
    } catch (error) {
      if (isSqliteError(error, 'SQLITE_CONSTRAINT_TRIGGER')) throw new ConflictException('Automation limit reached');
      throw error;
    }
  }

  async setEnabled(id: string, enabled: boolean): Promise<boolean> {
    const result = await this.database.getRepository(automationEntity).update(id, { enabled });
    return result.affected === 1;
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.database.getRepository(automationEntity).delete(id);
    return result.affected === 1;
  }

  async claimDate(id: string, date: string): Promise<boolean> {
    const result = await this.database.createQueryBuilder()
      .update(automationEntity)
      .set({ lastScheduleDate: date })
      .where('id = :id AND enabled = 1 AND (last_schedule_date IS NULL OR last_schedule_date < :date)', { id, date })
      .execute();
    return result.affected === 1;
  }

  async record(run: Omit<AutomationRun, 'id'>): Promise<void> {
    await this.database.getRepository(automationRunEntity).insert(run);
  }
}
