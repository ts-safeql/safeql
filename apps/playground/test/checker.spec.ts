import { describe, expect, it } from "vitest";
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
