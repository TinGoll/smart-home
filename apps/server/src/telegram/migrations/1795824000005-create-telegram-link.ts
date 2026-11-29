import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateTelegramLink1795824000005 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "telegram_link" (
        "id" INTEGER PRIMARY KEY CHECK ("id" = 1),
        "user_id" TEXT NOT NULL,
        "chat_id" TEXT NOT NULL
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "telegram_link"');
  }
}
