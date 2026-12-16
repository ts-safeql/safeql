import { loadSnapshot } from "@ts-safeql/engine";
import { describe, expect, it } from "vitest";
import { ReferenceOriginReader } from "./reference-check.ts";
import { SERVER_URL, runWithSetupDatabase } from "./test-database.ts";

describe("checkReferences", { skip: SERVER_URL === undefined }, () => {
  it("should find Postgres reading every reference where the resolver does", async () => {
    // ARRANGE
    const sql =
      "select m.first_name, (select t.name from team t where t.id = m.id) as team from member m";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 4, undescribed: 0, mismatches: [] });
  });

  it("should read a correlated reference beside the FROM items its subquery sees", async () => {
    // ARRANGE
    const sql = "select (select m.id from team t) as v from member m where m.id > 0";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 2, undescribed: 0, mismatches: [] });
  });

  it("should give a WITH query only the WITH queries written before it", async () => {
    // ARRANGE
    const sql =
      "with a as (select m.id from member m), member as (select 2 as id) select d.id from (select a.id from a) d, member";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 3, undescribed: 0, mismatches: [] });
  });

  it("should read a modified table by its schema, never as a WITH query of its name", async () => {
    // ARRANGE
    const sql = "with member as (select 1 as id) update member set id = 2 returning id";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 1, undescribed: 0, mismatches: [] });
  });

  it("should end a FROM clause at its next keyword, not at one in a string or comment", async () => {
    // ARRANGE
    const sql =
      "select m.id from member m /* where */ join team t on t.name = ')where' where m.id > 0";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 2, undescribed: 0, mismatches: [] });
  });

  it("should report a column Postgres reads at another position than the snapshot", async () => {
    // ARRANGE
    const sql = "select m.first_name from member m";

    // ACT
    const report = await runWithSetupDatabase({
      name: "reference-check-test",
      setup: "create table member (id int primary key, first_name text not null);",
      use: async (db) => {
        const snapshot = await loadSnapshot(db.sql, { checkUnions: false });
        await db.sql.unsafe("alter table member drop column first_name");
        await db.sql.unsafe("alter table member add column first_name text");
        return new ReferenceOriginReader(db.sql, snapshot).checkReferences([{ id: "stmt", sql }]);
      },
    });

    // ASSERT
    expect(report).toEqual({
      checked: 1,
      undescribed: 0,
      mismatches: [
        'stmt: "m"."first_name" at 7 resolves to public.member column 2, Postgres reads public.member column 3',
      ],
    });
  });
});

function runCheckReferences(sql: string) {
  return runWithSetupDatabase({
    name: "reference-check-test",
    setup: `create table member (id int primary key, first_name text not null); create table team (id int primary key, name text not null);`,
    use: async (db) => {
      const snapshot = await loadSnapshot(db.sql, { checkUnions: false });
      return new ReferenceOriginReader(db.sql, snapshot).checkReferences([{ id: "stmt", sql }]);
    },
  });
}
