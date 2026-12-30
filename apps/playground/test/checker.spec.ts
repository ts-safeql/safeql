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
        { line: 1, type: "{ id: number }" },
        { line: 2, type: "{ bio: string | null }" },
        { line: 3, type: "{ name: string }" },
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
});
