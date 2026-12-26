import { TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import dedent from "dedent";
import path from "path";
import { afterAll, describe, expect, it } from "vitest";
import { type EslintConnection, runEslint } from "./eslint-run";
import { CREATE_MEMBER, toDataSource, toMigration, TypeormProjects } from "./typeorm-project";

const ADD_NICKNAME = toMigration(
  "AddNickname1700000000001",
  'await queryRunner.query("ALTER TABLE member ADD nickname TEXT");',
);

const LOG_RUN = dedent`
  import { appendFileSync } from "fs";

  appendFileSync("runs.log", "run;");
`;

describe("the database of a TypeORM project", { timeout: 120_000 }, () => {
  const projects = TypeormProjects.use();
  const provisioner = new TestDatabaseProvisioner();
  const databaseNames: string[] = [];

  afterAll(() => Promise.all(databaseNames.map((name) => provisioner.removeDatabase(name))));

  it("should be used by the next ESLint process without running the project's files", async () => {
    // ARRANGE
    const { project, connection } = createProject(LOG_RUN);
    const first = await runEslint(project, connection);
    const runs = projects.read(project, "runs.log");

    // ACT
    const second = await runEslint(project, connection);

    // ASSERT
    expect(second).toEqual(['Invalid Query: column "nickname" does not exist']);
    expect(second).toEqual(first);
    expect(projects.read(project, "runs.log")).toBe(runs);
  });

  it("should be built again when the project adds a migration", async () => {
    // ARRANGE
    const { project, connection } = createProject("");
    await runEslint(project, connection);

    // ACT
    projects.write(project, { "src/migrations/2-add-nickname.ts": ADD_NICKNAME });
    const messages = await runEslint(project, connection);

    // ASSERT
    expect(messages).toEqual(["Query is missing type annotation"]);
  });

  it("should be linted against when its data source prints and rejects a promise", async () => {
    // ARRANGE
    const { project, connection } = createProject(dedent`
      console.log("injected env (3) from .env");
      Promise.reject(new Error("nobody awaits this"));
    `);

    // ACT
    const messages = await runEslint(project, connection);

    // ASSERT
    expect(messages).toEqual(['Invalid Query: column "nickname" does not exist']);
  });

  function createProject(header: string) {
    const project = projects.create({
      "package.json": JSON.stringify({ type: "module" }),
      "src/migrations/1-create-member.ts": CREATE_MEMBER,
      "src/data-source.ts": toDataSource('migrations: ["src/migrations/*.ts"]', header),
      "src/query.ts": dedent`
        import { dataSource } from "./data-source.js";

        dataSource.query("SELECT nickname FROM member");
      `,
    });

    const databaseName = provisioner.generateDatabaseName();
    databaseNames.push(databaseName);

    projects.link(
      path.join(__dirname, ".."),
      path.join(project, "node_modules/@ts-safeql/plugin-typeorm"),
    );

    const connection: EslintConnection = { connectionUrl: provisioner.serverUrl, databaseName };
    return { project, connection };
  }
});
