import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { MEMBER_MIGRATIONS, toDataSource, TypeormProjects } from "./typeorm-project";

const BOTH_MIGRATIONS = ["CreateMember1700000000000", "InsertMember1700000000001"];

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
});
