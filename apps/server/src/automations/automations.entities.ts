import type { AutomationRule, AutomationRun } from '@smart-home/shared';
import { EntitySchema } from 'typeorm';

export const automationEntity = new EntitySchema<AutomationRule & { lastScheduleDate: string | null }>({
  name: 'Automation',
  tableName: 'automations',
  columns: {
    id: { type: String, primary: true },
    name: { type: String },
    enabled: { type: Boolean },
    trigger: { type: 'simple-json' },
    action: { type: 'simple-json' },
    lastScheduleDate: { name: 'last_schedule_date', type: String, nullable: true },
  },
});

export const automationRunEntity = new EntitySchema<AutomationRun>({
  name: 'AutomationRun',
  tableName: 'automation_runs',
  columns: {
    id: { type: Number, primary: true, generated: 'increment' },
    ruleId: { name: 'rule_id', type: String },
    ruleName: { name: 'rule_name', type: String },
    occurredAt: { name: 'occurred_at', type: String },
    outcome: { type: String },
  },
});
