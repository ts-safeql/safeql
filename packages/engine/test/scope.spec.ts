import { describe, expect, it } from "vitest";
import { listColumnResolutions } from "../src/index";
import { OID, SNAPSHOT } from "../src/core/testing/catalog-fixture";
import { resolveNullabilities, parseTree } from "../src/core/testing/engine";

const TABLES: Readonly<Record<number, string>> = {
  0: "computed",
  [OID.member]: "member",
  [OID.team]: "team",
};

describe("listColumnResolutions", () => {
  it("should read the nearest FROM item for a qualified name in a LATERAL item", () => {
    // ARRANGE
    const sql =
      "select x.id from (member m cross join lateral (select m.id) x) j, team m cross join lateral (select m.id) x";

    // ACT
    const result = listResolutions(sql);

    // ASSERT
    expect(result).toEqual(["x.id team.1", "m.id member.1", "m.id team.1"]);
  });

  it("should resolve a join's alias and its USING columns to the tables inside it", () => {
    // ARRANGE
    const aliased = "select j.first_name, j.id from (member m join team t using (id)) j";
    const rightJoined = "select id from member right join team using (id)";

    // ACT
    const result = [listResolutions(aliased), listResolutions(rightJoined)];

    // ASSERT
    expect(result).toEqual([["j.first_name member.2", "j.id member.1"], ["id team.1"]]);
  });
});

describe("nullability by column scope", () => {
  it("should type a column read through a join's alias as nullable on the nulled side", () => {
    // ARRANGE
    const sql =
      "select j.first_name, j.team_id from (member m left join (select id as team_id from team) t on true) j where j.first_name is not null";

    // ACT
    const result = resolveNullabilities({ sql, names: ["first_name", "team_id"] });

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable"]);
  });

  it("should read an aggregate's name over a subquery's whole row as a column", () => {
    // ARRANGE
    const sql =
      "select (select coalesce(sum(q), 0) from (select id as sum from member where false) q) as v";

    // ACT
    const result = resolveNullabilities({ sql, names: ["v"] });

    // ASSERT
    expect(result).toEqual(["nullable"]);
  });

  it("should hide the row of that name behind a target or FROM item named old or new", () => {
    // ARRANGE
    const names = ["id"];
    const targetNamedOld = "insert into member as old (id) values (1) returning old.id";

    const itemNamedNew =
      "update member set id = 1 from team as new where new.id = member.id returning new.id";

    // ACT
    const result = [
      resolveNullabilities({ sql: targetNamedOld, names }),
      resolveNullabilities({ sql: itemNamedNew, names }),
    ];

    // ASSERT
    expect(result).toEqual([["nonnull"], ["nonnull"]]);
  });
});

function listResolutions(sql: string): string[] {
  return [...listColumnResolutions(parseTree(sql), SNAPSHOT)]
    .sort((a, b) => a.location - b.location)
    .map(({ location, origin }) => {
      const [reference] = /^[\w.]+/.exec(sql.slice(location)) ?? [];
      return `${reference} ${TABLES[origin.table]}.${origin.column}`;
    });
}
