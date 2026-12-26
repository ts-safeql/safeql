import dedent from "dedent";
import fs from "fs";
import path from "path";
import { type TestDatabaseHandle, TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import type { EntityClass } from "@ts-safeql/plugin-utils";
import type { Sql } from "postgres";
import { afterAll, afterEach, beforeAll } from "vitest";
import plugin from "../src/index";

type PluginConfig = Parameters<typeof plugin.factory>[0];

const DEFAULT_CONFIG: PluginConfig = { dataSource: "src/data-source.ts" };

const DROP_SCHEMAS = dedent`
  DROP SCHEMA IF EXISTS app CASCADE;
  DROP SCHEMA public CASCADE;
  CREATE SCHEMA public;
`;

/** Writes TypeORM projects to disk and builds a test database from them with the plugin. */
export class TypeormProjects {
  private readonly folders: string[] = [];
  private database: TestDatabaseHandle | undefined;

  /** Sets up the test database, and removes the projects after each test. */
  static use(): TypeormProjects {
    const projects = new TypeormProjects();

    beforeAll(async () => {
      projects.database = await new TestDatabaseProvisioner().create();
    });

    afterEach(async () => {
      projects.removeFolders();
      await projects.clearDatabase();
    });

    afterAll(async () => {
      await projects.database?.remove();
    });

    return projects;
  }

  getSql(): Sql {
    if (this.database === undefined) {
      throw new Error("The test database is created in beforeAll");
    }

    return this.database.sql;
  }

  create(files: Record<string, string>): string {
    const folder = fs.mkdtempSync(path.join(__dirname, ".project-"));
    this.folders.push(folder);
    this.write(folder, { "package.json": "{}", "tsconfig.json": "{}", ...files });
    return folder;
  }

  write(folder: string, files: Record<string, string>) {
    for (const [name, source] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
      fs.writeFileSync(path.join(folder, name), source);
    }
  }

  read(folder: string, name: string): string {
    return fs.readFileSync(path.join(folder, name), "utf8");
  }

  link(target: string, link: string) {
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(target, link, "junction");
  }

  async build(projectDir: string, config = DEFAULT_CONFIG) {
    const { buildDatabase } = plugin.factory(config);
    const databaseUrl = this.database?.url ?? "";
    return await buildDatabase?.handler({ databaseUrl, sql: this.getSql(), projectDir });
  }

  /** Returns the files a build depends on, relative to the project, after a trip through JSON as SafeQL stores it. */
  listFiles(projectDir: string, sources: unknown): string[] {
    const { buildDatabase } = plugin.factory(DEFAULT_CONFIG);
    const files = buildDatabase?.listFiles(JSON.parse(JSON.stringify(sources))) ?? [];
    return [...new Set(files)].map((file) => path.relative(projectDir, file)).sort();
  }

  hasEntity(sources: unknown, entity: EntityClass): boolean {
    const { buildDatabase } = plugin.factory(DEFAULT_CONFIG);
    return buildDatabase?.hasEntity?.(sources, entity) ?? false;
  }

  async clearDatabase() {
    await this.getSql().unsafe(DROP_SCHEMAS);
  }

  async listAppliedMigrations(): Promise<string[]> {
    const rows = await this.getSql()<
      { name: string }[]
    >`SELECT name FROM migrations ORDER BY timestamp`;

    return rows.map(({ name }) => name);
  }

  async listColumns(table: string): Promise<string[]> {
    const rows = await this.getSql()<{ name: string }[]>`
      SELECT column_name AS name FROM information_schema.columns WHERE table_name = ${table} ORDER BY 1
    `;

    return rows.map(({ name }) => name);
  }

  private removeFolders() {
    for (const folder of this.folders.splice(0)) {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  }
}

export function toMigration(name: string, up: string): string {
  return dedent`
  import type { MigrationInterface, QueryRunner } from "typeorm";

  export class ${name} implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
      ${up}
    }

    async down(): Promise<void> {}
  }
`;
}

export const CREATE_MEMBER = toMigration(
  "CreateMember1700000000000",
  'await queryRunner.query("CREATE TABLE member (id INTEGER PRIMARY KEY, first_name TEXT NOT NULL)");',
);

export const INSERT_MEMBER = toMigration(
  "InsertMember1700000000001",
  "await queryRunner.query(\"INSERT INTO member VALUES (1, 'first')\");",
);

export const MEMBER_MIGRATIONS = {
  "src/migrations/1-create-member.ts": CREATE_MEMBER,
  "src/migrations/2-insert-member.ts": INSERT_MEMBER,
};

export const MEMBER_BARREL = dedent`
  export * from "./1-create-member";
  export * from "./2-insert-member";
`;

export function toDataSource(options: string, header?: string): string {
  return dedent`
  import { DataSource } from "typeorm";
  ${header ?? ""}

  export const dataSource = new DataSource({ type: "postgres", ${options} });
`;
}
