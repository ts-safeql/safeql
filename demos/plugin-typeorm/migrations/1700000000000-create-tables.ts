import type { MigrationInterface, QueryRunner } from "typeorm";

export class CreateTables1700000000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE person (
        id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        name text NOT NULL
      )
    `);

    await queryRunner.query(`
      CREATE TABLE starship (
        id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        name text NOT NULL,
        captain_id int REFERENCES person (id)
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE starship");
    await queryRunner.query("DROP TABLE person");
  }
}
