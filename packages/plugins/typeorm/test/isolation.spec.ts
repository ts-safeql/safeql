import { TestDatabaseProvisioner, type TestDatabaseHandle } from "@ts-safeql/test-utils";
import dedent from "dedent";
import { createServer } from "http";
import fs from "fs";
import type { AddressInfo } from "net";
import path from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CREATE_MEMBER, MEMBER_MIGRATIONS, toMigration, TypeormProjects } from "./typeorm-project";

const LISTED_FOLDER = { migrations: ["src/migrations/*.ts"] };

describe("running the project's files", () => {
  const projects = TypeormProjects.use();
  let userDatabase: TestDatabaseHandle;

  beforeAll(async () => {
    userDatabase = await new TestDatabaseProvisioner().create();
  });

  afterAll(() => userDatabase.remove());

  it.each([
    {
      moment: "on import",
      type: "commonjs",
      connect: dedent`
        export const members = dataSource
          .initialize()
          .then(() => dataSource.getRepository(Member).find());
      `,
    },
    {
      moment: "with a driver of its own, over and over",
      type: "module",
      connect: dedent`
        import pg from "pg";

        async function connect() {
          const client = new pg.Client(dataSource.options.url);
          await client.connect();
          await client.query("CREATE TABLE created_on_import ()");
        }

        const retry = () => connect().catch(() => setTimeout(retry, 1));
        retry();
      `,
    },
  ])("should leave its database alone when it connects $moment", async ({ type, connect }) => {
    // ARRANGE
    const project = projects.create({
      ...MEMBER_MIGRATIONS,
      "package.json": JSON.stringify({ type }),
      "src/data-source.ts": toConnectingDataSource(connect),
    });

    // ACT
    await projects.build(project);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    const tables = await userDatabase.sql`SELECT relname FROM pg_stat_user_tables`;
    expect(applied).toHaveLength(2);
    expect(tables).toEqual([]);
  });

  it.each([
    {
      reach: "another database of the same server",
      up: dedent`
        const client = new Client({ connectionString: "$DATABASE_URL" });
        await client.connect();
        await client.query("CREATE TABLE created_by_migration ()");
        await client.end();
      `,
      reason: "SafeQL runs your data source and migration files offline",
    },
    {
      reach: "a web server",
      up: 'await fetch("$SERVER_URL/customers", { method: "POST" });',
      reason: "fetch failed: SafeQL runs your data source and migration files offline",
    },
  ])("should stop a migration that reaches $reach", async ({ up, reason }) => {
    // ARRANGE
    const requests: (string | undefined)[] = [];

    const server = createServer(({ url }, response) => {
      requests.push(url);
      response.end();
    });

    const serverUrl = await new Promise<string>((resolve) => {
      server.listen(0, () => resolve(`http://localhost:${toPort(server.address())}`));
    });

    const code = up.replace("$DATABASE_URL", userDatabase.url).replace("$SERVER_URL", serverUrl);

    const project = projects.create({
      "src/migrations/1-create-member.ts": CREATE_MEMBER,
      "src/migrations/2-reach-out.ts": dedent`
        import { Client } from "pg";

        ${toMigration("ReachOut1700000000001", code)}
      `,
    });

    // ACT
    const build = projects.build(project, LISTED_FOLDER);

    // ASSERT
    await expect(build).rejects.toThrow(
      `TypeORM migration failed (in "ReachOut1700000000001"): ${reason}`,
    );

    server.close();
    await expect(userDatabase.sql`SELECT relname FROM pg_stat_user_tables`).resolves.toEqual([]);
    expect(requests).toEqual([]);
  });

  it("should let a migration query the lint database in every way TypeORM has", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/1-create-member.ts": CREATE_MEMBER,
      "src/migrations/2-insert-members.ts": toMigration(
        "InsertMembers1700000000001",
        dedent`
          await queryRunner.commitTransaction();
          await queryRunner.query("INSERT INTO member VALUES (1, 'a')");
          await queryRunner.manager.query("INSERT INTO member VALUES (2, 'b')");
          await queryRunner.connection.query("INSERT INTO member VALUES (3, 'c')");
          await queryRunner.connection.transaction(async (manager) => {
            await manager.query("INSERT INTO member VALUES (4, 'd')");
          });
          await queryRunner.startTransaction();
        `,
      ),
    });

    // ACT
    await projects.build(project, LISTED_FOLDER);

    // ASSERT
    const rows = await projects.getSql()`SELECT id FROM member ORDER BY id`;
    expect(rows).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]);
  });

  it("should leave no temporary files", async () => {
    // ARRANGE
    const project = projects.create({ ...MEMBER_MIGRATIONS, "tmp/.keep": "" });
    const folder = path.join(project, "tmp");
    vi.stubEnv("TMPDIR", folder);

    // ACT
    await projects.build(project, LISTED_FOLDER);
    vi.unstubAllEnvs();

    // ASSERT
    await vi.waitFor(() => expect(fs.readdirSync(folder)).toEqual([".keep"]), { timeout: 5000 });
  });

  function toConnectingDataSource(connect: string) {
    return dedent`
      import { DataSource, EntitySchema } from "typeorm";

      const Member = new EntitySchema({
        name: "member",
        columns: { id: { type: Number, primary: true } },
      });

      export const dataSource = new DataSource({
        type: "postgres",
        url: "${userDatabase.url}",
        entities: [Member],
        migrations: ["src/migrations/*.ts"],
        synchronize: true,
        migrationsRun: true,
      });

      ${connect}
    `;
  }
});

function toPort(address: string | AddressInfo | null): number | undefined {
  return typeof address === "object" ? address?.port : undefined;
}
