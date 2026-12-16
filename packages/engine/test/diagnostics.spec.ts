import { describe, expect, it } from "vitest";
import { OID, buildCatalog } from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

describe("duplicate column diagnostics", () => {
  it.each([
    ["the first repeated name", "select |id, id from member"],
    ["an alias", "select 1 |id, 2 id"],
    ["a name written in upper case", "select m.|ID, t.ID from member m, team t"],
    [
      "the result, not a WITH query of that name",
      "with id as (select 1) select a.|id, b.id from a, b",
    ],
    ["the SELECT of a star", "with m as (select 1) |select * from member, team"],
    ["the RETURNING of a star", "update member set role = 'a' from team |returning *"],
    ["a name after text outside ASCII", "select 'é' as note, m.|id, t.id from member m, team t"],
  ])("should point at %s", (_, marked) => {
    // ARRANGE
    const sql = marked.replace("|", "");
    const column = { name: "id", typeOid: OID.int4, tableOid: 0, columnNumber: 0 };
    const main = { kind: "described", params: [], columns: [column, column] } as const;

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
