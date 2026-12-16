import { describe, expect, it } from "vitest";
import { resolveNullabilities } from "../src/core/testing/engine";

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
