import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateTemperatureSamples1795824000004 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "temperature_samples" (
        "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        "device_id" varchar NOT NULL,
        "friendly_name" varchar NOT NULL,
        "recorded_at" integer NOT NULL,
        "celsius" real NOT NULL
      )
    `);
    await queryRunner.query('CREATE INDEX "temperature_samples_device_time" ON "temperature_samples" ("device_id", "recorded_at")');
    await queryRunner.query('CREATE INDEX "temperature_samples_time" ON "temperature_samples" ("recorded_at")');
    await queryRunner.query(`
      CREATE TRIGGER "limit_temperature_samples" AFTER INSERT ON "temperature_samples"
      BEGIN
        DELETE FROM "temperature_samples" WHERE "id" <= NEW."id" - 20000;
      END
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "temperature_samples"');
  }
}
