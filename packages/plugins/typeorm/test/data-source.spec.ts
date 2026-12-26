import dedent from "dedent";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  MEMBER_BARREL,
  MEMBER_MIGRATIONS,
  toDataSource,
  toMigration,
  TypeormProjects,
} from "./typeorm-project";

const BOTH_MIGRATIONS = ["CreateMember1700000000000", "InsertMember1700000000001"];

type Example = { shape: string; files: Record<string, string>; dataSource?: string };

describe("the data source file", () => {
  const projects = TypeormProjects.use();

  it.each<Example>([
    {
      shape: "a glob relative to its package",
      files: { "src/data-source.ts": toDataSource('migrations: ["src/migrations/*.ts"]') },
    },
    {
      shape: "a folder",
      files: { "src/data-source.ts": toDataSource('migrations: ["src/migrations"]') },
    },
    {
      shape: "options a file exports for a framework to create the data source",
      files: {
        "src/data-source.ts": dedent`
          import type { DataSourceOptions } from "typeorm";

          const options: DataSourceOptions = { type: "postgres", migrations: ["src/migrations/*.ts"] };

          export default options;
        `,
      },
    },
    {
      shape: "a data source an async function connects",
      files: {
        "src/data-source.ts": dedent`
          import { DataSource } from "typeorm";

          const createDataSource = async () => {
            const dataSource = new DataSource({ type: "postgres", migrations: ["src/migrations/*.ts"] });
            return await dataSource.initialize();
          };

          export const dataSource = createDataSource();
        `,
      },
    },
    {
      shape: "a data source exported twice, next to its options",
      files: {
        "src/data-source.ts": dedent`
          import { DataSource, type DataSourceOptions } from "typeorm";

          export const options: DataSourceOptions = { type: "postgres" };

          export const dataSource = new DataSource({ ...options, migrations: ["src/migrations/*.ts"] });

          export default dataSource;
        `,
      },
    },
    {
      shape: "a glob next to a __dirname the file declares",
      files: {
        "package.json": JSON.stringify({ type: "module" }),
        "src/data-source.ts": toDataSource(
          "migrations: [`${__dirname}/migrations/*.ts`]",
          dedent`
            import path from "node:path";
            import { fileURLToPath } from "node:url";

            const __filename = fileURLToPath(import.meta.url);
            const __dirname = path.dirname(__filename);
          `,
        ),
      },
    },
    {
      shape: "a file that connects only when it is run itself",
      files: {
        "src/data-source.ts": dedent`
          import { DataSource } from "typeorm";

          export const dataSource = new DataSource({
            type: "postgres",
            migrations: ["src/migrations/*.ts"],
          });

          if (require.main === module) {
            throw new Error("SafeQL imports this file");
          }
        `,
      },
    },
    {
      shape: "a glob set by a file of a package without side effects",
      files: {
        "package.json": JSON.stringify({ sideEffects: false }),
        "src/env.ts": 'process.env.MIGRATIONS = "src/migrations/*.ts";',
        "src/data-source.ts": toDataSource(
          "migrations: [process.env.MIGRATIONS!]",
          'import "./env";',
        ),
      },
    },
    {
      shape: "a glob set by a package that is imported first",
      files: {
        "node_modules/load-env/index.js": 'process.env.MIGRATIONS = "src/migrations/*.ts";',
        "src/env.ts": "export const migrations = [process.env.MIGRATIONS!];",
        "src/data-source.ts": dedent`
          import "load-env";
          import { DataSource } from "typeorm";
          import { migrations } from "./env";

          export const dataSource = new DataSource({ type: "postgres", migrations });
        `,
      },
    },
    {
      shape: "a glob in a JavaScript file",
      files: {
        "src/data-source.js": dedent`
          const { join } = require("path");
          const { DataSource } = require("typeorm");

          module.exports = new DataSource({
            type: "postgres",
            migrations: [join(__dirname, "migrations", "*.ts")],
          });
        `,
      },
      dataSource: "src/data-source.js",
    },
  ])(
    "should give the migrations of $shape",
    async ({ files, dataSource = "src/data-source.ts" }) => {
      // ARRANGE
      const project = projects.create({
        ...MEMBER_MIGRATIONS,
        "src/migrations/index.ts": MEMBER_BARREL,
        ...files,
      });

      // ACT
      await projects.build(project, { dataSource });

      // ASSERT
      const applied = await projects.listAppliedMigrations();
      expect(applied).toEqual(BOTH_MIGRATIONS);
    },
  );

  it("should find what its globs match in folders with the characters of a glob", async () => {
    // ARRANGE
    const project = path.join(projects.create({}), "Dropbox (Personal)/[app]/{team}");

    projects.write(project, {
      ...MEMBER_MIGRATIONS,
      "package.json": "{}",
      "src/member.entity.ts": "export class Member {}",
      "src/data-source.ts": toDataSource(dedent`
        entities: [__dirname + "/*.entity{.ts,.js}"],
        migrations: [__dirname + "/migrations/*{.ts,.js}"],
      `),
    });

    // ACT
    const sources = await projects.build(project);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    const file = path.join(project, "src/member.entity.ts");
    expect(applied).toEqual(BOTH_MIGRATIONS);
    expect(projects.hasEntity(sources, { name: "Member", file })).toBe(true);
  });

  it("should resolve its globs from its own package when another package is linted", async () => {
    // ARRANGE
    const project = projects.create({
      ...MEMBER_MIGRATIONS,
      "src/data-source.ts": toDataSource('migrations: ["src/migrations/*.ts"]'),
    });

    const linted = projects.create({});

    // ACT
    await projects.build(linted, { dataSource: path.join(project, "src/data-source.ts") });

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toEqual(BOTH_MIGRATIONS);
  });

  it("should create its schema and name TypeORM's tables as it does", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/1-create-team.ts": toMigration(
        "CreateTeam1700000000000",
        'await queryRunner.query("CREATE TABLE app.team (id INTEGER)");',
      ),
      "src/data-source.ts": toDataSource(dedent`
        schema: "app",
        metadataTableName: "orm_metadata",
        migrationsTableName: "orm_migrations",
        migrations: ["src/migrations/*.ts"],
      `),
    });

    // ACT
    await projects.build(project);

    const tables = await projects.getSql()`
      SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'app' ORDER BY 1
    `;

    // ASSERT
    const names = tables.map(({ name }) => name);
    expect(names).toEqual(["orm_metadata", "orm_migrations", "team"]);
  });

  it("should use the plugin's options in place of its own", async () => {
    // ARRANGE
    const project = projects.create({
      ...MEMBER_MIGRATIONS,
      "src/data-source.ts": toDataSource(dedent`
        schema: "production",
        metadataTableName: "production_metadata",
        migrationsTableName: "production_migrations",
        migrations: ["dist/migrations/*.js"],
      `),
    });

    // ACT
    await projects.build(project, {
      dataSource: "src/data-source.ts",
      schema: "app",
      metadataTableName: "orm_metadata",
      migrationsTableName: "orm_migrations",
      migrations: ["src/migrations/*.ts"],
    });

    const applied = await projects.getSql()`SELECT name FROM app.orm_migrations ORDER BY timestamp`;

    // ASSERT
    const names = applied.map(({ name }) => name);
    expect(names).toEqual(BOTH_MIGRATIONS);
  });

  it("should not be needed when the plugin's options list the migrations", async () => {
    // ARRANGE
    const project = projects.create(MEMBER_MIGRATIONS);

    // ACT
    await projects.build(project, { migrations: ["src/migrations/*.ts"] });

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toEqual(BOTH_MIGRATIONS);
  });

  it("should ask for the source files when a glob points at output that isn't built", async () => {
    // ARRANGE
    const project = projects.create({
      ...MEMBER_MIGRATIONS,
      "src/data-source.ts": toDataSource('migrations: ["dist/migrations/*.js"]'),
    });

    // ACT
    const build = projects.build(project);

    // ASSERT
    await expect(build).rejects.toThrow(
      `No migration file matches "${path.join(project, "dist/migrations/*.js")}". If it points at build output, list the source files instead.`,
    );

    await expect(build).rejects.toThrow('such as: migrations: ["src/migrations/*.ts"]');
  });

  it.each([
    { lists: "none", options: "synchronize: true" },
    { lists: "only something else", options: "migrations: [class Member {}]" },
  ])("should ask for the migrations when it lists $lists", async ({ options }) => {
    // ARRANGE
    const project = projects.create({ "src/data-source.ts": toDataSource(options) });

    // ACT
    const build = projects.build(project);

    // ASSERT
    await expect(build).rejects.toThrow("SafeQL found no migrations to build the database from.");
  });

  it.each([
    { count: 0, source: "export const options = {};" },
    {
      count: 2,
      source: dedent`
        import { DataSource } from "typeorm";

        export const billing = new DataSource({ type: "postgres" });
        export const catalog = new DataSource({ type: "postgres" });
      `,
    },
  ])("should say so when it exports $count data sources", async ({ count, source }) => {
    // ARRANGE
    const project = projects.create({ "src/data-source.ts": source });

    // ACT
    const build = projects.build(project);

    // ASSERT
    await expect(build).rejects.toThrow(
      `"${path.join(project, "src/data-source.ts")}" exports ${count} TypeORM data sources.`,
    );
  });

  it.each([
    { stop: "throws", source: 'throw new Error("DB_HOST is not set");' },
    {
      stop: "ends the process",
      source: 'console.error("DB_HOST is not set");\nprocess.exit(1);',
    },
  ])("should give the reason and the way around it when it $stop", async ({ source }) => {
    // ARRANGE
    const project = projects.create({ ...MEMBER_MIGRATIONS, "src/data-source.ts": source });

    // ACT
    const build = projects.build(project);

    // ASSERT
    await expect(build).rejects.toThrow(
      [
        `SafeQL couldn't run "${path.join(project, "src/data-source.ts")}": DB_HOST is not set`,
        "To build the database without running it, replace `dataSource` with `migrations` in your ESLint config, such as:",
        'typeorm({ migrations: ["src/migrations/*.ts"] })',
        "Add `schema`, `metadataTableName` and `migrationsTableName` if your data source sets them.",
      ].join("\n"),
    );
  });

  it("should give the reason when the promise it exports rejects", async () => {
    // ARRANGE
    const project = projects.create({
      "src/data-source.ts": 'export const dataSource = Promise.reject(new Error("no secret"));',
    });

    // ACT
    const build = projects.build(project);

    // ASSERT
    const file = path.join(project, "src/data-source.ts");
    await expect(build).rejects.toThrow(`SafeQL couldn't run "${file}": no secret\n`);
  });

  it("should be stopped when it waits forever", { timeout: 60_000 }, async () => {
    // ARRANGE
    const project = projects.create({
      "package.json": JSON.stringify({ type: "module" }),
      "src/data-source.ts": dedent`
        import net from "net";

        const connect = () => new Promise<void>((resolve) => {
          const socket = net.connect(5432, "localhost", resolve);
          socket.on("error", () => setTimeout(() => connect().then(resolve), 100));
        });

        await connect();
      `,
    });

    // ACT
    const build = projects.build(project);

    // ASSERT
    const file = path.join(project, "src/data-source.ts");

    await expect(build).rejects.toThrow(
      `SafeQL couldn't run "${file}": it was still waiting for something after 30 seconds`,
    );
  });

  it("should count the files it reads and the packages it uses as its own", async () => {
    // ARRANGE
    const project = projects.create({
      ...MEMBER_MIGRATIONS,
      ".env": "DB_SCHEMA=app",
      ".env.local": "DB_SCHEMA=local",
      "config/database.json": '{ "folder": "src/migrations" }',
      "node_modules/read-env/index.js": 'require("fs").readFileSync(".env.local");',
      "node_modules/read-env/package.json": '{ "version": "1.0.0" }',
      "src/data-source.ts": toDataSource(
        "migrations: [config.folder + '/*.ts']",
        dedent`
          import fs from "fs";
          import { readFile } from "fs/promises";
          import "read-env";

          process.loadEnvFile();
          fs.readFile("config/local.json", () => {});
          const config = JSON.parse(await readFile("config/database.json", "utf8"));
        `,
      ),
    });

    // ACT
    const sources = await projects.build(project);

    // ASSERT
    expect(projects.listFiles(project, sources)).toEqual([
      "../../node_modules/typeorm/package.json",
      ".env",
      ".env.local",
      "config/database.json",
      "config/local.json",
      "node_modules/read-env/package.json",
      "src/data-source.ts",
      "src/migrations/1-create-member.ts",
      "src/migrations/2-insert-member.ts",
      "tsconfig.json",
    ]);
  });

  it.each([
    { failure: "throws", source: 'throw new Error("no host");', name: "src/settings.ts" },
    { failure: "can't be parsed", source: "export const = 1;", name: "src/settings.ts" },
    {
      failure: "lists a migration that fails",
      source: toMigration("Broken1700000000002", 'await queryRunner.query("oops");'),
      name: "src/migrations/3-broken.ts",
    },
  ])("should name the files of a failed build when it $failure", async ({ source, name }) => {
    // ARRANGE
    const project = projects.create({
      "src/settings.ts": "",
      "src/data-source.ts": toDataSource(
        'migrations: ["src/migrations/*.ts"]',
        'import "./settings";',
      ),
      [name]: source,
    });

    // ACT
    const build = projects.build(project);

    // ASSERT
    const sources = await build.then(null, (error: { sources: unknown }) => error.sources);
    const files = projects.listFiles(project, sources);
    expect(files).toEqual(expect.arrayContaining(["src/data-source.ts", name]));
  });
});
