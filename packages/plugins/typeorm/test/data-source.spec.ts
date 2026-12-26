import dedent from "dedent";
import path from "path";
import { describe, expect, it } from "vitest";
import { MEMBER_BARREL, MEMBER_MIGRATIONS, toDataSource, TypeormProjects } from "./typeorm-project";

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
});
