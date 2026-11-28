import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateHomeSettings1795824000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "rooms" (
        "id" varchar PRIMARY KEY NOT NULL,
        "name" varchar NOT NULL,
        "name_key" varchar NOT NULL UNIQUE
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "device_preferences" (
        "device_id" varchar PRIMARY KEY NOT NULL,
        "display_name" varchar,
        "room_id" varchar REFERENCES "rooms" ("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query('CREATE INDEX "device_preferences_room" ON "device_preferences" ("room_id")');
    await queryRunner.query(`
      CREATE TABLE "dashboard_preferences" (
        "id" integer PRIMARY KEY CHECK ("id" = 1),
        "show_offline_devices" boolean NOT NULL DEFAULT 1 CHECK ("show_offline_devices" IN (0, 1))
      )
    `);
    await queryRunner.query('INSERT INTO "dashboard_preferences" ("id") VALUES (1)');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "dashboard_preferences"');
    await queryRunner.query('DROP TABLE "device_preferences"');
    await queryRunner.query('DROP TABLE "rooms"');
  }
}
