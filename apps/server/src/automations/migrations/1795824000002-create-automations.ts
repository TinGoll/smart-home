import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAutomations1795824000002 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "automations" (
        "id" varchar PRIMARY KEY NOT NULL,
        "name" varchar NOT NULL,
        "enabled" boolean NOT NULL CHECK ("enabled" IN (0, 1)),
        "trigger" text NOT NULL,
        "action" text NOT NULL,
        "last_schedule_date" varchar
      )
    `);
    await queryRunner.query(`
      CREATE TRIGGER "limit_automations" BEFORE INSERT ON "automations"
      WHEN (SELECT COUNT(*) FROM "automations") >= 32
      BEGIN
        SELECT RAISE(ABORT, 'Automation limit reached');
      END
    `);
    await queryRunner.query(`
      CREATE TABLE "automation_runs" (
        "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        "rule_id" varchar NOT NULL,
        "rule_name" varchar NOT NULL,
        "occurred_at" varchar NOT NULL,
        "outcome" varchar NOT NULL
      )
    `);
    await queryRunner.query(`
      CREATE TRIGGER "limit_automation_runs" AFTER INSERT ON "automation_runs"
      BEGIN
        DELETE FROM "automation_runs" WHERE "id" <= NEW."id" - 100;
      END
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "automation_runs"');
    await queryRunner.query('DROP TABLE "automations"');
  }
}
