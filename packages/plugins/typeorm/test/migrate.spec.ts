import dedent from "dedent";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  CREATE_MEMBER,
  INSERT_MEMBER,
  MEMBER_MIGRATIONS,
  toMigration,
  TypeormProjects,
} from "./typeorm-project";

const LISTED_FOLDER = { migrations: ["src/migrations/*.ts"] };

describe("the migrations", () => {
  const projects = TypeormProjects.use();

  it("should run in the order of their timestamps, whatever their file names", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/a.ts": INSERT_MEMBER,
      "src/migrations/b.ts": CREATE_MEMBER,
    });

    // ACT
    await projects.build(project, LISTED_FOLDER);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toEqual(["CreateMember1700000000000", "InsertMember1700000000001"]);
  });

  it("should leave out exports of a matched file that are not migrations", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/1-create-member.ts": CREATE_MEMBER,
      "src/migrations/helpers.ts": dedent`
        export const tableName = "member";
        export function buildMigration() {
          return { up() {} };
        }
      `,
      "src/migrations/1-create-member.d.ts": dedent`
        export default class CreateMember1700000000000 {
          up(): Promise<void>;
        }
      `,
    });

    // ACT
    await projects.build(project, LISTED_FOLDER);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toEqual(["CreateMember1700000000000"]);
  });

  it("should fail when a listed file exports none", async () => {
    // ARRANGE
    const project = projects.create({
      ...MEMBER_MIGRATIONS,
      "src/seeds.ts": "export const up = async () => {};",
    });

    // ACT
    const build = projects.build(project, { migrations: ["src/migrations/*.ts", "src/seeds.ts"] });

    // ASSERT
    await expect(build).rejects.toThrow(
      `No file that matches "${path.join(project, "src/seeds.ts")}" exports a TypeORM migration.`,
    );
  });

  it("should name the one that fails, and close its connections", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/1-create-member.ts": CREATE_MEMBER,
      "src/migrations/2-broken.ts": toMigration(
        "Broken1700000000001",
        'await queryRunner.query("ALTER TABLE nope ADD COLUMN x INT");',
      ),
    });

    // ACT
    const build = projects.build(project, LISTED_FOLDER);

    // ASSERT
    await expect(build).rejects.toThrow(
      'TypeORM migration failed (in "Broken1700000000001"): relation "nope" does not exist',
    );

    await expect.poll(countMigrationConnections).toBe(0);
  });

  async function countMigrationConnections() {
    const [{ count }] = await projects.getSql()<{ count: number }[]>`
      SELECT count(*)::int AS count
      FROM pg_stat_activity
      WHERE datname = current_database() AND application_name <> 'postgres.js'
    `;

    return count;
  }
});
