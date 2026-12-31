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

  it("should say so when the schema breaks the database, and work again once it is fixed", async () => {
    // ARRANGE
    const checker = new PlaygroundChecker();

    const endless = dedent`
      CREATE FUNCTION count_up(n int) RETURNS int LANGUAGE plpgsql
        AS 'BEGIN RETURN count_up(n + 1); END';
      SELECT count_up(1);
    `;

    // ACT
    const broken = await checker.check({ schema: endless, code });
    const fixed = await checker.check({ schema, code });

    // ASSERT
    expect(broken).toEqual({
      kind: "schema-error",
      message: "The database stopped while it ran the schema.",
      position: null,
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
