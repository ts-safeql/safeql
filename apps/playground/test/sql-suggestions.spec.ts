import { CompletionContext, type CompletionSource } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { insertBacktick, SqlSuggestions } from "../src/sql-suggestions";

const id = { name: "id", sql: "id", type: "integer" };
const name = { name: "name", sql: "name", type: "text" };

const tables = [
  {
    name: "person",
    sql: "person",
    columns: [id, name, { ...id, name: "team_id", sql: "team_id" }],
    foreignKeys: [{ columns: ["team_id"], table: "team", targetColumns: ["id"] }],
  },
  {
    name: "team",
    sql: "team",
    columns: [id, { name: "Size", sql: '"Size"', type: "integer" }],
    foreignKeys: [],
  },
  { name: "tag", sql: "tag", columns: [name], foreignKeys: [] },
];

describe("SqlSuggestions", () => {
  it("should suggest the columns of the tables in the query", async () => {
    expect(await suggest("sql`SELECT | FROM person`")).toEqual(["id", "name", "team_id", "person"]);
  });

  it("should suggest every column while the query has no table", async () => {
    const columns = ["id", "name", "team_id", "id", '"Size"', "name"];

    expect(await suggest("sql`SELECT |")).toEqual(columns);
  });

  it("should name the table of a column that two tables of the query have", async () => {
    expect(await suggest("sql`SELECT | FROM person, team`")).toEqual([
      "person.id",
      "name",
      "team_id",
      "team.id",
      '"Size"',
      "person",
      "team",
    ]);

    expect(await suggest("sql`SELECT | FROM person p LEFT JOIN team AS t ON true`")).toEqual([
      "p.id",
      "name",
      "team_id",
      "t.id",
      '"Size"',
      "p",
      "t",
    ]);
  });

  it("should suggest a join for each foreign key, in both directions", async () => {
    expect(await suggest("sql`SELECT 1 FROM person p JOIN | WHERE true`")).toEqual([
      "team ON team.id = p.team_id",
      "person",
      "team",
      "tag",
    ]);

    expect(await suggest("sql`SELECT 1 FROM team JOIN |`")).toEqual([
      "person ON team.id = person.team_id",
      "person",
      "team",
      "tag",
    ]);
  });

  it("should suggest the condition of a join", async () => {
    const [condition] = await suggest("sql`SELECT 1 FROM person p JOIN team t ON |`");

    expect(condition).toBe("t.id = p.team_id");
  });

  it("should suggest tables after FROM", async () => {
    expect(await suggest("sql`SELECT id FROM |`")).toEqual(["person", "team", "tag"]);
  });

  it("should suggest the columns of an alias", async () => {
    const code = "sql<{ id: number }>`SELECT p.| FROM person AS p JOIN team ON true`";

    expect(await suggest(code)).toEqual(["id", "name", "team_id"]);
  });

  it("should suggest columns after a value from the code", async () => {
    const code = "sql`SELECT id FROM team WHERE id = ${id} AND |`";

    expect(await suggest(code)).toEqual(["id", '"Size"', "team"]);
  });

  it("should not suggest columns outside a query, in a string or after a name", async () => {
    expect(await suggest("const text = `SELECT |`;")).toEqual([]);
    expect(await suggest("sql`SELECT ' | ' FROM person`")).toEqual([]);
    expect(await suggest("sql`SELECT id | FROM person`")).toEqual([]);
  });
});

describe("insertBacktick", () => {
  it("should close the query that a backtick opens, and step over its end", () => {
    expect(typeBacktick("sql|;")).toBe("sql`|`;");
    expect(typeBacktick("sql`SELECT 1|`;")).toBe("sql`SELECT 1`|;");
  });

  it("should leave every other backtick to the editor", () => {
    expect(typeBacktick("mysql|")).toBeUndefined();
    expect(typeBacktick("sql`SELECT 1|")).toBeUndefined();
  });
});

function typeBacktick(code: string): string | undefined {
  const anchor = code.indexOf("|");
  const { extension } = new SqlSuggestions();
  const doc = code.replace("|", "");
  const state = EditorState.create({ doc, selection: { anchor }, extensions: extension });
  const change = insertBacktick(state);

  if (!change) {
    return undefined;
  }

  const next = state.update(change).state;
  const { head } = next.selection.main;
  return `${next.sliceDoc(0, head)}|${next.sliceDoc(head)}`;
}

async function suggest(code: string): Promise<string[]> {
  const suggestions = new SqlSuggestions();
  suggestions.useTables(tables);

  const pos = code.indexOf("|");
  const doc = code.replace("|", "");
  const state = EditorState.create({ doc, extensions: suggestions.extension });
  const sources = state.languageDataAt<CompletionSource>("autocomplete", pos);
  const context = new CompletionContext(state, pos, false);
  const results = await Promise.all(sources.map((source) => source(context)));

  return results.flatMap((result) => {
    return (result?.options ?? []).map(({ label, apply }) => String(apply ?? label));
  });
}
