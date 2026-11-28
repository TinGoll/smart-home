import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PruneRoomAssignments1795824000001 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DELETE FROM "device_preferences" WHERE "room_id" IS NULL AND "display_name" IS NULL');
    await queryRunner.query(`
      CREATE TRIGGER "prune_room_assignments" BEFORE DELETE ON "rooms"
      BEGIN
        DELETE FROM "device_preferences" WHERE "room_id" = OLD."id" AND "display_name" IS NULL;
      END
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TRIGGER "prune_room_assignments"');
  }
}
