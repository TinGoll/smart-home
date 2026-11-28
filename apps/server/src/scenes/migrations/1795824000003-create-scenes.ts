import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateScenes1795824000003 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "scenes" (
        "id" varchar PRIMARY KEY NOT NULL,
        "name" varchar NOT NULL,
        "actions" text NOT NULL
      )
    `);
    await queryRunner.query(`
      CREATE TRIGGER "limit_scenes" BEFORE INSERT ON "scenes"
      WHEN (SELECT COUNT(*) FROM "scenes") >= 32
      BEGIN
        SELECT RAISE(ABORT, 'Scene limit reached');
      END
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "scenes"');
  }
}
