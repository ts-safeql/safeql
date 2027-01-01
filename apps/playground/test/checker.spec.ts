import { describe, expect, it, onTestFinished, vi } from "vitest";
import { PlaygroundChecker } from "../src/checker/checker";

const schema = "CREATE TABLE person (id int NOT NULL, name text NOT NULL, bio text);";

describe("PlaygroundChecker", () => {
  it("should give the type of each query, whether or not it has an annotation", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();

    const code = [
      "sql<{ id: number }>`SELECT id FROM person`;",
      "sql<{ bio: string }>`SELECT bio FROM person`;",
      "sql`SELECT name FROM person`;",
      "sql`SELECT nmae FROM person`;",
    ].join("\n");

    // ACT
    const result = await checker.check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({
      messages: [{ line: 2 }, { line: 3 }, { line: 4 }],
      types: [
        { line: 1, type: "{ id: number }", isAccepted: true },
        { line: 2, type: "{ bio: string | null }", isAccepted: false },
        { line: 3, type: "{ name: string }", isAccepted: false },
      ],
    });
  });

  it.each([
    {
      library: "Kysely",
      code: [
        'import { sql } from "kysely";',
        "sql<{ id: number }>`SELECT id FROM person`;",
        "sql`SELECT bio FROM person`;",
      ],
      types: [
        { line: 2, type: "{ id: number }", isAccepted: true },
        { line: 3, type: "{ bio: string | null }", isAccepted: false },
      ],
    },
    {
      library: "Postgres.js",
      code: [
        'import postgres from "postgres";',
        "const sql = postgres();",
        "sql<{ id: number }[]>`SELECT id FROM person`;",
        "sql`SELECT bio FROM person`;",
      ],
      types: [
        { line: 3, type: "{ id: number }[]", isAccepted: true },
        { line: 4, type: "{ bio: string | null }[]", isAccepted: false },
      ],
    },
  ])("should give the types of queries that $library sends", async ({ code, types }) => {
    // ARRANGE
    const checker = new PlaygroundChecker();

    // ACT
    const result = await checker.check({ schema, code: code.join("\n") });

    // ASSERT
    expect(result).toMatchObject({ types });
  });

  it("should check the Zod schema of a Slonik query", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();

    const code = [
      'import { type DatabasePool, sql } from "slonik";',
      'import { z } from "zod";',
      "declare const pool: DatabasePool;",
      "pool.query(sql.type(z.object({ id: z.number() }))`SELECT id FROM person`);",
      "pool.query(sql.type(z.object({ bio: z.string() }))`SELECT bio FROM person`);",
      "pool.query(sql.type(z.object({ id: z.number() }))`SELECT idd FROM person`);",
    ].join("\n");

    // ACT
    const result = await checker.check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({
      messages: [
        { line: 5, message: expect.stringContaining("z.string().nullable()") },
        { line: 6, message: expect.stringContaining('column "idd" does not exist') },
      ],
    });
  });

  it("should ignore an import that is inside a comment", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();
    const code = ['// import { sql } from "kysely";', "sql`SELECT idd FROM person`;"].join("\n");

    // ACT
    const result = await checker.check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({ messages: [{ line: 2 }] });
  });

  it("should give the types of queries that TypeORM sends", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();

    const code = [
      'import type { DataSource } from "typeorm";',
      "declare const dataSource: DataSource;",
      'dataSource.query<{ id: number }[]>("SELECT id FROM person");',
      'dataSource.query("SELECT bio FROM person");',
      "dataSource.sql`SELECT name FROM person`;",
    ].join("\n");

    // ACT
    const result = await checker.check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({
      types: [
        { line: 3, type: "{ id: number }[]" },
        { line: 4, type: "{ bio: string | null }[]" },
        { line: 5, type: "{ name: string }[]" },
      ],
    });
  });

  it("should check code that imports reflect-metadata", async () => {
    // ARRANGE
    const schema = "CREATE TABLE team (id int PRIMARY KEY);";
    const code = [
      'import "reflect-metadata";',
      'import { Column, DataSource, Entity, PrimaryColumn } from "typeorm";',
      "@Entity() export class Team { @PrimaryColumn() id!: number; @Column() nope!: string; }",
      'export const dataSource = new DataSource({ type: "postgres", entities: [Team] });',
      'const rows = await dataSource.createQueryBuilder(Team, "t").getOne();',
    ].join("\n");

    // ACT
    const result = await new PlaygroundChecker().check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({
      messages: [{ message: expect.stringContaining("column t.nope does not exist") }],
    });
  });

  it("should not run a query whose variable is named like an entity property", async () => {
    // ARRANGE
    const schema = "CREATE TABLE team (id int PRIMARY KEY);";
    const code = [
      'import { Column, DataSource, Entity, ManyToOne, PrimaryColumn } from "typeorm";',
      "@Entity() export class Team { @PrimaryColumn() id!: number; @Column() nope!: string; }",
      "@Entity() export class Person { @PrimaryColumn() id!: number; @ManyToOne(() => Team) team!: Team; }",
      'export const dataSource = new DataSource({ type: "postgres", entities: [Team, Person] });',
      'const team = await dataSource.createQueryBuilder(Team, "t").getOne();',
    ].join("\n");

    // ACT
    const result = await new PlaygroundChecker().check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({
      messages: [{ message: expect.stringContaining("column t.nope does not exist") }],
    });
  });

  it("should check entities and a data source that are exported in a separate statement", async () => {
    // ARRANGE
    const schema = "CREATE TABLE team (id int PRIMARY KEY);";
    const code = [
      'import { Column, DataSource, Entity, PrimaryColumn } from "typeorm";',
      "@Entity() class Team { @PrimaryColumn() id!: number; @Column() nope!: string; }",
      "const dataSource = new DataSource({ type: 'postgres', entities: [Team] });",
      "export { Team, dataSource };",
      'const rows = await dataSource.createQueryBuilder(Team, "t").getOne();',
    ].join("\n");

    // ACT
    const result = await new PlaygroundChecker().check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({
      messages: [{ message: expect.stringContaining("column t.nope does not exist") }],
    });
  });

  it("should keep an enum that an entity refers to", async () => {
    // ARRANGE
    const schema = "CREATE TABLE person (id int PRIMARY KEY, role text NOT NULL);";
    const code = [
      'import { Column, DataSource, Entity, PrimaryColumn } from "typeorm";',
      'enum Role { admin = "admin", user = "user" }',
      "@Entity() export class Person {",
      "  @PrimaryColumn() id!: number;",
      '  @Column({ type: "enum", enum: Role }) role!: Role;',
      "  @Column() nope!: string;",
      "}",
      'export const dataSource = new DataSource({ type: "postgres", entities: [Person] });',
      'const rows = await dataSource.createQueryBuilder(Person, "p").getOne();',
    ].join("\n");

    // ACT
    const result = await new PlaygroundChecker().check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({
      messages: [{ message: expect.stringContaining("column p.nope does not exist") }],
    });
  });

  it("should check a data source built from an EntitySchema", async () => {
    // ARRANGE
    const schema = "CREATE TABLE team (id int PRIMARY KEY);";
    const code = [
      'import { DataSource, EntitySchema } from "typeorm";',
      "export const Team = new EntitySchema({",
      '  name: "team",',
      "  columns: {",
      "    id: { type: Number, primary: true },",
      "    nope: { type: String },",
      "  },",
      "});",
      'export const dataSource = new DataSource({ type: "postgres", entities: [Team] });',
      'const rows = await dataSource.createQueryBuilder("team", "t").getOne();',
    ].join("\n");

    // ACT
    const result = await new PlaygroundChecker().check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({
      messages: [{ message: expect.stringContaining("column t.nope does not exist") }],
    });
  });

  it("should check with the new schema after it changes", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();
    const code = "sql<{ id: number }>`SELECT id FROM person`;";
    await checker.check({ schema, code });

    // ACT
    const result = await checker.check({ schema: schema.replace("id int", "id text"), code });

    // ASSERT
    expect(result).toMatchObject({ types: [{ line: 1, type: "{ id: string }" }] });
  });

  it("should check with the new TypeORM entity after it changes", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();

    const code = [
      'import { Column, DataSource, Entity, PrimaryColumn } from "typeorm";',
      "@Entity()",
      "export class Person {",
      "  @PrimaryColumn() id!: number;",
      "  @Column() email!: string;",
      "}",
      'export const dataSource = new DataSource({ type: "postgres", entities: [Person] });',
      'export const find = () => dataSource.createQueryBuilder(Person, "person").getMany();',
    ].join("\n");

    // ACT
    const before = await checker.check({ schema, code });
    const after = await checker.check({ schema, code: code.replace("email", "bio") });

    // ASSERT
    expect(before).toMatchObject({
      messages: [{ message: "Invalid Query: column person.email does not exist" }],
    });
    expect(after).toMatchObject({ messages: [] });
  });

  it("should check queries outside of a function without running them", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();

    const code = [
      'import { Column, DataSource, Entity, PrimaryColumn, type Repository } from "typeorm";',
      "const table = getTable();",
      'function getTable() { return "person"; }',
      "@Entity(table)",
      "export class Member {",
      "  @PrimaryColumn() id!: number;",
      "  @Column() name!: string;",
      "}",
      'export const dataSource = new DataSource({ type: "postgres", entities: [Member] });',
      "declare const members: Repository<Member>;",
      'members.createQueryBuilder("m").where("m.age = 1").getMany();',
      'const rows = await dataSource.createQueryBuilder(Member, "m").where("m.city = 1").getMany();',
    ].join("\n");

    // ACT
    const result = await checker.check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({
      messages: [
        { line: 11, message: "Invalid Query: column m.age does not exist" },
        { line: 12, message: "Invalid Query: column m.city does not exist" },
      ],
    });
  });

  it("should report a name that the code uses without defining it", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();

    const code = [
      'import { sql } from "kysely";',
      "declare const db: Kysely<{ person: { id: number } }>;",
      "sql<{ id: string }>`SELECT id FROM person`.execute(people);",
      "setTimeout(() => console.log(new URL('https://safeql.dev'), sql.nope), 1);",
    ].join("\n");

    // ACT
    const result = await checker.check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({
      messages: [
        { line: 2, message: "Cannot find name 'Kysely'." },
        { line: 3, message: expect.stringContaining("Type annotation doesn't match") },
        { line: 3, message: "Cannot find name 'people'." },
      ],
    });
  });

  it("should report an undefined name that the worker defines as a global", async () => {
    // ARRANGE
    vi.stubGlobal("name", ""); // the browser's worker has a global `name`
    onTestFinished(() => void vi.unstubAllGlobals());
    const checker = new PlaygroundChecker();
    const code = "sql<{ id: number }>`SELECT id FROM person WHERE bio = ${name}`;";

    // ACT
    const result = await checker.check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({ messages: [{ message: "Cannot find name 'name'." }] });
  });

  it("should list the tables and views of the schema with their columns", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();

    const schema = `
      CREATE SCHEMA app;
      CREATE TABLE app.team (id int PRIMARY KEY, "Size" varchar(3));
      CREATE TABLE person (team_id int REFERENCES app.team (id));
      CREATE VIEW big_team AS SELECT id FROM app.team;
    `;

    // ACT
    const result = await checker.check({ schema, code: "" });

    // ASSERT
    expect(result).toMatchObject({
      tables: [
        {
          name: "app.team",
          sql: "app.team",
          columns: [
            { name: "id", sql: "id", type: "integer" },
            { name: "Size", sql: '"Size"', type: "character varying(3)" },
          ],
          foreignKeys: [],
        },
        {
          name: "person",
          foreignKeys: [{ columns: ["team_id"], table: "app.team", targetColumns: ["id"] }],
        },
        { name: "big_team", sql: "big_team", columns: [{ name: "id" }] },
      ],
    });
  });

  it("should read the type of a JSON column from its JSON Schema", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();

    const schema = `
      CREATE EXTENSION pg_jsonschema;
      CREATE TABLE person (
        settings jsonb NOT NULL CHECK (
          jsonb_matches_schema('{
            "type": "object",
            "properties": { "theme": { "type": "string" } },
            "required": ["theme"]
          }', settings)
        )
      );
    `;

    // ACT
    const result = await checker.check({ schema, code: "sql`SELECT settings FROM person`;" });

    // ASSERT
    expect(result).toMatchObject({ types: [{ type: "{ settings: { theme: string } }" }] });
  });

  it("should say where the schema is wrong, and work again once it is fixed", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();
    const code = "sql<{ id: number }>`SELECT id FROM person`;";

    // ACT
    const broken = await checker.check({ schema: "CREATE TABEL person (id int);", code });
    const fixed = await checker.check({ schema, code });

    // ASSERT
    expect(broken).toEqual({
      kind: "schema-error",
      message: 'syntax error at or near "TABEL"',
      position: 7,
    });

    expect(fixed).toMatchObject({ kind: "checked", messages: [] });
  });

  it("should say where the schema is wrong after an emoji", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();
    const schema = "-- 🎉\nCREATE TABEL person (id int);";

    // ACT
    const result = await checker.check({ schema, code: "" });

    // ASSERT
    expect(result).toMatchObject({ position: schema.indexOf("TABEL") });
  });

  it("should cap the number of queries only when asked to", async () => {
    // ARRANGE
    const code = "sql`SELECT id FROM person`;\n".repeat(3);

    // ACT, ASSERT
    await expect(new PlaygroundChecker({ maxQueries: 2 }).check({ schema, code })).rejects.toThrow(
      "up to 2 queries",
    );
    await expect(new PlaygroundChecker().check({ schema, code })).resolves.toMatchObject({
      kind: "checked",
    });
  });
});
