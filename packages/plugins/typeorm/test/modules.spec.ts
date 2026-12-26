import dedent from "dedent";
import path from "path";
import { describe, expect, it } from "vitest";
import { MEMBER_MIGRATIONS, toDataSource, TypeormProjects } from "./typeorm-project";

const BOTH_MIGRATIONS = ["CreateMember1700000000000", "InsertMember1700000000001"];
const LISTED_FOLDER = 'migrations: ["src/migrations/*.ts"]';

describe("the modules a data source file imports", () => {
  const projects = TypeormProjects.use();

  it("should each have their own path, in every way to ask for it", async () => {
    // ARRANGE
    const project = projects.create({
      ...MEMBER_MIGRATIONS,
      "src/data-source.ts": toDataSource(
        'migrations: folders.map((folder) => path.join(folder, "*-*.ts"))',
        dedent`
          import path from "path";
          import { folders } from "./migrations/folders";
        `,
      ),
      "src/migrations/folders.ts": dedent`
        import path from "path";
        import { fileURLToPath } from "url";

        export const folders = [
          __dirname,
          path.dirname(__filename),
          fileURLToPath(new URL(".", import.meta.url)),
          import.meta.dirname,
          path.dirname(import.meta.filename),
        ];
      `,
    });

    // ACT
    await projects.build(project);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toEqual(BOTH_MIGRATIONS);
  });

  it("should get their packages from the workspace package they are in", async () => {
    // ARRANGE
    const workspace = projects.create({
      "packages/db/package.json": JSON.stringify({ name: "@app/db", main: "src/index.ts" }),
      "packages/db/src/index.ts": dedent`
        import { folder } from "folder-names";

        export const migrations = ["src/" + folder + "/*.ts"];
      `,
      "packages/db/node_modules/folder-names/index.js": 'exports.folder = "migrations";',
    });

    const project = path.join(workspace, "packages/api");

    projects.write(project, {
      ...MEMBER_MIGRATIONS,
      "package.json": "{}",
      "src/data-source.ts": toDataSource("migrations", 'import { migrations } from "@app/db";'),
    });

    projects.link(path.join(workspace, "packages/db"), path.join(project, "node_modules/@app/db"));

    // ACT
    await projects.build(project);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toEqual(BOTH_MIGRATIONS);
  });

  it.each(["commonjs", "module"])(
    "should share one typeorm with the packages of a %s project",
    async (type) => {
      // ARRANGE
      const project = projects.create({
        ...MEMBER_MIGRATIONS,
        "package.json": JSON.stringify({ type }),
        "src/data-source.ts": toDataSource(
          "migrations: isDataSource(new DataSource({ type: 'postgres' })) ? ['src/migrations/*.ts'] : []",
          'import { isDataSource } from "typeorm-check";',
        ),
        "node_modules/typeorm-check/index.js": dedent`
          const { DataSource } = require("typeorm");
          exports.isDataSource = (value) => value instanceof DataSource;
        `,
      });

      // ACT
      await projects.build(project);

      // ASSERT
      const applied = await projects.listAppliedMigrations();
      expect(applied).toEqual(BOTH_MIGRATIONS);
    },
  );

  it.each([
    { type: "commonjs", build: "require" },
    { type: "module", build: "import" },
  ])("should get the $build build of a package in a $type project", async ({ type, build }) => {
    // ARRANGE
    const project = projects.create({
      ...MEMBER_MIGRATIONS,
      "package.json": JSON.stringify({ type }),
      "src/data-source.ts": toDataSource(
        `migrations: build === "${build}" ? ["src/migrations/*.ts"] : []`,
        'import build from "dual-package";',
      ),
      "node_modules/dual-package/package.json": JSON.stringify({
        exports: { import: "./index.mjs", require: "./index.cjs" },
      }),
      "node_modules/dual-package/index.mjs": 'export default "import";',
      "node_modules/dual-package/index.cjs": 'module.exports = "require";',
    });

    // ACT
    await projects.build(project);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toEqual(BOTH_MIGRATIONS);
  });

  it("should load a package that has only ES modules in a CommonJS project", async () => {
    // ARRANGE
    const project = projects.create({
      ...MEMBER_MIGRATIONS,
      "src/data-source.ts": toDataSource("migrations", 'import { migrations } from "esm-package";'),
      "node_modules/esm-package/package.json": JSON.stringify({
        type: "module",
        exports: { import: "./index.js" },
      }),
      "node_modules/esm-package/index.js": 'export const migrations = ["src/migrations/*.ts"];',
    });

    // ACT
    await projects.build(project);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toEqual(BOTH_MIGRATIONS);
  });

  it.each(["commonjs", "module"])(
    "should include entities that import each other in a %s project",
    async (type) => {
      // ARRANGE
      const project = projects.create({
        ...MEMBER_MIGRATIONS,
        "package.json": JSON.stringify({ type }),
        "tsconfig.base.json": JSON.stringify({
          compilerOptions: { experimentalDecorators: true, emitDecoratorMetadata: true },
        }),
        "tsconfig.json": JSON.stringify({ extends: "./tsconfig.base.json", include: ["test"] }),
        "src/data-source.ts": toDataSource(
          `entities: [Member, Team], ${LISTED_FOLDER}`,
          dedent`
            import { Member } from "./member.js";
            import { Team } from "./team.js";
          `,
        ),
        "src/member.ts": dedent`
          import { Column, Entity, ManyToOne, PrimaryColumn, Relation } from "typeorm";
          import { type Named, Team } from "./team.js";
          export { Named } from "./team.js";

          @Entity()
          export class Member implements Named {
            @PrimaryColumn()
            id: number;

            @Column()
            name: string;

            @ManyToOne(() => Team, (team) => team.members)
            team: Relation<Team>;
          }
        `,
        "src/team.ts": dedent`
          import { Entity, OneToMany, PrimaryColumn, Relation } from "typeorm";
          import { Member } from "./member.js";

          export interface Named {
            name: string;
          }

          @Entity()
          export class Team {
            @PrimaryColumn()
            id: number;

            @OneToMany(() => Member, (member) => member.team)
            members: Relation<Member>[];
          }
        `,
      });

      // ACT
      await projects.build(project);

      // ASSERT
      const applied = await projects.listAppliedMigrations();
      expect(applied).toEqual(BOTH_MIGRATIONS);
    },
  );
});
