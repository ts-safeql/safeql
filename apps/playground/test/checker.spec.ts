import dedent from "dedent";
import { describe, expect, it, vi } from "vitest";
import { PlaygroundChecker } from "../src/checker/checker";
import { TypeScriptProgramBuilder } from "../src/checker/typescript-program";

const schema = "CREATE TABLE person (id int NOT NULL, name text NOT NULL, bio text);";
const code = "sql<{ id: number }>`SELECT id FROM person`;";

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
        { line: 1, type: "{ id: number }" },
        { line: 2, type: "{ bio: string | null }" },
        { line: 3, type: "{ name: string }" },
      ],
    });
  });

  it("should give the type of a query after one that uses the row of another query", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();

    const code = dedent`
      const [person] = await sql<{ id: number }>\`SELECT id FROM person\`;
      sql<{ name: string }>\`SELECT name FROM person WHERE id = \${person.id}\`;
      sql<{ bio: string | null }>\`SELECT bio FROM person\`;
    `;

    // ACT
    const result = await checker.check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({
      messages: [],
      types: [
        { line: 1, type: "{ id: number }" },
        { line: 2, type: "{ name: string }" },
        { line: 3, type: "{ bio: string | null }" },
      ],
    });
  });

  it("should read the types of a file once, however many of its queries are right", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();
    const code = "sql<{ id: number }>`SELECT id FROM person`;\n".repeat(5);
    const build = vi.spyOn(TypeScriptProgramBuilder.prototype, "build");

    // ACT
    const result = await checker.check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({
      messages: [],
      types: Array(5).fill({ type: "{ id: number }" }),
    });
    expect(build).toHaveBeenCalledOnce();
  });

  it("should check with the new schema after it changes", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();
    await checker.check({ schema, code });

    // ACT
    const result = await checker.check({ schema: schema.replace("id int", "id text"), code });

    // ASSERT
    expect(result).toMatchObject({ types: [{ line: 1, type: "{ id: string }" }] });
  });

  it("should finish each check when the schema changes during it", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();
    const schemas = ["int", "text", "bool"].map((type) => schema.replace("id int", `id ${type}`));
    await checker.check({ schema, code: "" });

    // ACT
    const results = await Promise.all(schemas.map((each) => checker.check({ schema: each, code })));

    // ASSERT
    expect(results).toMatchObject([
      { types: [{ type: "{ id: number }" }] },
      { types: [{ type: "{ id: string }" }] },
      { types: [{ type: "{ id: boolean }" }] },
    ]);
  });

  it.each([
    ["empties search_path, as pg_dump does", "SELECT set_config('search_path', '', false);"],
    ["leaves a transaction open", "BEGIN;"],
  ])("should check with a schema that %s", async (_, start) => {
    // ARRANGE
    const checker = new PlaygroundChecker();
    const table = "CREATE TABLE public.person (id int NOT NULL);";

    // ACT
    const result = await checker.check({ schema: `${start} ${table}`, code });

    // ASSERT
    expect(result).toMatchObject({ kind: "checked", messages: [] });
  });

  it.each(["eslint-disable", 'eslint @ts-safeql/check-sql: "off"'])(
    "should give the type of a query whose errors are turned off with %s",
    async (comment) => {
      // ARRANGE
      const checker = new PlaygroundChecker();
      const quiet = `/* ${comment} */ sql<{ id: string }>\`SELECT id FROM person\`;`;

      // ACT
      const result = await checker.check({ schema, code: quiet });

      // ASSERT
      expect(result).toMatchObject({ messages: [], types: [{ type: "{ id: number }" }] });
    },
  );

  it("should check the tag that a comment sets", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();
    const options = { connections: { databaseUrl: "postgres://db", targets: [{ tag: "db" }] } };
    const comment = `/* eslint @ts-safeql/check-sql: ["error", ${JSON.stringify(options)}] */`;
    const wrong = "db<{ id: string }>`SELECT id FROM person`;";

    // ACT
    const result = await checker.check({ schema, code: `${comment} ${wrong}` });

    // ASSERT
    expect(result).toMatchObject({ messages: [{ messageId: "incorrectTypeAnnotations" }] });
  });

  it("should say where the schema is wrong after an emoji", async () => {
    // ARRANGE
    const schema = "SELECT '🐘'; CREATE TABEL person (id int);";

    // ACT
    const result = await new PlaygroundChecker().check({ schema, code });

    // ASSERT
    expect(result).toMatchObject({ kind: "schema-error", position: schema.indexOf("TABEL") });
  });

  it("should say where the schema is wrong, and work again once it is fixed", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();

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

  describe("restricted", () => {
    it.each(["eslint-disable", 'eslint @ts-safeql/check-sql: "off"'])(
      "should report the errors of code with the comment %s",
      async (comment) => {
        // ARRANGE
        const checker = new PlaygroundChecker({ isRestricted: true });
        const wrong = `/* ${comment} */ sql<{ id: string }>\`SELECT id FROM person\`;`;

        // ACT
        const result = await checker.check({ schema, code: wrong });

        // ASSERT
        expect(result).toMatchObject({ messages: [{ messageId: "incorrectTypeAnnotations" }] });
      },
    );

    it("should run the schema without superuser rights", async () => {
      // ARRANGE
      const checker = new PlaygroundChecker({ isRestricted: true });

      // ACT
      const result = await checker.check({ schema: "SELECT pg_read_file('PG_VERSION');", code });

      // ASSERT
      expect(result).toEqual({
        kind: "schema-error",
        message: "permission denied for function pg_read_file",
        position: null,
      });
    });

    it("should check with a schema that creates each common kind of object", async () => {
      // ARRANGE
      const checker = new PlaygroundChecker({ isRestricted: true });

      const schema = dedent`
        CREATE SCHEMA shop;
        CREATE TYPE shop.size AS ENUM ('small', 'large');
        CREATE TABLE shop.shirt (id serial PRIMARY KEY, size shop.size NOT NULL);
        CREATE VIEW shirt_size AS SELECT size FROM shop.shirt;
        CREATE FUNCTION count_shirts() RETURNS int LANGUAGE sql
          AS 'SELECT count(*)::int FROM shop.shirt';
      `;

      const code = dedent`
        sql<{ id: number; size: "small" | "large" }>\`SELECT id, size FROM shop.shirt\`;
        sql<{ size: "small" | "large" | null }>\`SELECT size FROM shirt_size\`;
        sql<{ count: number | null }>\`SELECT count_shirts() AS count\`;
      `;

      // ACT
      const result = await checker.check({ schema, code });
      const onPage = await new PlaygroundChecker().check({ schema, code });

      // ASSERT
      expect(result).toMatchObject({
        kind: "checked",
        types: [{ line: 1 }, { line: 2 }, { line: 3 }],
      });
      expect(result).toEqual(onPage);
    });

    it("should check up to a hundred queries at once", async () => {
      // ARRANGE
      const checker = new PlaygroundChecker({ isRestricted: true });
      const query = "sql<{ id: number }>`SELECT id FROM person`;\n";

      // ACT
      const hundred = await checker.check({ schema, code: query.repeat(100) });
      const more = checker.check({ schema, code: query.repeat(101) });

      // ASSERT
      expect(hundred).toMatchObject({ kind: "checked", messages: [] });
      await expect(more).rejects.toThrow(
        "The playground checks up to 100 queries at once, and this has 101.",
      );
    });
  });
});
