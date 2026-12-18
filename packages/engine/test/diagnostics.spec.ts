import { describe, expect, it } from "vitest";
import { OID, buildCatalog, buildColumn, buildRelation } from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

const MEMBER = buildRelation({
  oid: 80_000,
  name: "member",
  columns: [buildColumn({ number: 1, name: "name", typeOid: OID.text, notNull: "none" })],
});

describe("duplicate column diagnostics", () => {
  it.each([
    ["the first repeated name", "id id", "select |id, id from member"],
    ["an alias", "id id", "select 1 |id, 2 id"],
    ["an alias of a string with the same text", "id id", "select 'id' as |id, 2 as id"],
    ["a name written in upper case", "id id", "select m.|ID, t.ID from member m, team t"],
    [
      "the result, not a WITH query of that name",
      "id id",
      "with id as (select 1) select a.|id, b.id from a, b",
    ],
    ["the first arm of a UNION", "id id", "select 1 |id, 2 id union select 3 id, 4 id"],
    ["the SELECT of a star", "id id", "with m as (select 1) |select * from member, team"],
    ["the SELECT of a star over a join", "id id", "|select * from a join b on a.id = b.id"],
    ["a column written after a star", "id name id", "select m.*, |t.id from member m, team t"],
    ["the RETURNING of a star", "id id", "update member set role = 'a' from team |returning *"],
    [
      "a name after text outside ASCII",
      "note id id",
      "select 'é' as note, m.|id, t.id from member m, team t",
    ],
  ])("should point at %s", (_, names, marked) => {
    // ARRANGE
    const sql = marked.replace("|", "");

    const columns = names.split(" ").map((name) => {
      return { name, typeOid: OID.int4, tableOid: 0, columnNumber: 0 };
    });

    const main = { kind: "described", params: [], columns } as const;

    // ACT
    const { diagnostics } = resolveAnalysis({
      sql,
      main,
      settings: { snapshot: buildCatalog({}) },
    });

    const positions = diagnostics.map((each) => each.position);

    // ASSERT
    expect(positions).toEqual([marked.indexOf("|") + 1]);
  });
});

describe("diagnostics placed by the parser", () => {
  it("should count characters, not bytes, before the position", () => {
    // ARRANGE
    const marked = "insert into member (name) values ('é') on conflict |(name) do nothing";
    const main = { kind: "described", params: [], columns: null } as const;

    // ACT
    const { diagnostics } = resolveAnalysis({
      sql: marked.replace("|", ""),
      main,
      settings: { snapshot: buildCatalog({ relations: [MEMBER] }) },
    });

    const positions = diagnostics.map((each) => each.position);

    // ASSERT
    expect(positions).toEqual([marked.indexOf("|") + 1]);
  });

  it("should say a deferrable arbiter is refused once a row is inserted", () => {
    // ARRANGE
    const deferrable = {
      name: "member_name_key",
      kind: "unique",
      primary: false,
      deferrable: true,
      keyColumns: [1],
      predicate: null,
    } as const;

    const member = { ...MEMBER, keyIndexes: [deferrable] };
    const main = { kind: "described", params: [], columns: null } as const;

    // ACT
    const { diagnostics } = resolveAnalysis({
      sql: "insert into member (name) values ('a') on conflict (name) do nothing",
      main,
      settings: { snapshot: buildCatalog({ relations: [member] }) },
    });

    const hints = diagnostics.map((each) => each.hint);

    // ASSERT
    expect(hints).toEqual([
      "PostgreSQL prepares this statement but refuses it once a row is inserted (55000).",
    ]);
  });
});
