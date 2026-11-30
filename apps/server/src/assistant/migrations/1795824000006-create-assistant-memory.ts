import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAssistantMemory1795824000006 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "assistant_memory" (
        "id" INTEGER PRIMARY KEY AUTOINCREMENT,
        "owner_id" TEXT NOT NULL,
        "text" TEXT NOT NULL CHECK (length("text") BETWEEN 1 AND 200),
        "updated_at" INTEGER NOT NULL,
        UNIQUE ("owner_id", "text")
      )
    `);
    await queryRunner.query(`
      CREATE TRIGGER "limit_assistant_memory" BEFORE INSERT ON "assistant_memory"
      WHEN (SELECT COUNT(*) FROM "assistant_memory" WHERE "owner_id" = NEW."owner_id") >= 50
        AND NOT EXISTS (
          SELECT 1 FROM "assistant_memory" WHERE "owner_id" = NEW."owner_id" AND "text" = NEW."text"
        )
      BEGIN
        SELECT RAISE(ABORT, 'Assistant memory limit reached');
      END
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "assistant_memory"');
  }
}
