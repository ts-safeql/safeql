import type { MigrationInterface, QueryRunner } from "typeorm";

export class CreateBilling1700000000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("CREATE TABLE invoice (id INTEGER PRIMARY KEY)");
  }

  async down(): Promise<void> {}
}
