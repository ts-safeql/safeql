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
    expect(report).toEqual({ checked: 4, unresolved: 0, undescribed: 0, mismatches: [] });
  });

  it("should read a correlated reference beside the FROM items its subquery sees", async () => {
    // ARRANGE
    const sql = "select (select m.id from team t) as v from member m where m.id > 0";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 2, unresolved: 0, undescribed: 0, mismatches: [] });
  });

  it("should give a WITH query only the WITH queries written before it", async () => {
    // ARRANGE
    const sql =
      "with a as (select m.id from member m), member as (select 2 as id) select d.id from (select a.id from a) d, member";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 3, unresolved: 0, undescribed: 0, mismatches: [] });
  });

  it("should read a modified table by its schema, never as a WITH query of its name", async () => {
    // ARRANGE
    const sql = "with member as (select 1 as id) update member set id = 2 returning id";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 1, unresolved: 0, undescribed: 0, mismatches: [] });
  });

  it("should compare the references in a join condition and in ORDER BY", async () => {
    // ARRANGE
    const sql = "select 1 from member m join team t on m.id = t.id order by t.name";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 3, unresolved: 0, undescribed: 0, mismatches: [] });
  });

  it("should read a LATERAL item's reference past a later item of the same name", async () => {
    // ARRANGE
    const sql = "select (select x.v from lateral (select m.id as v) x, team m) as v from member m";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 2, unresolved: 0, undescribed: 0, mismatches: [] });
  });

  it("should read a column PostgreSQL casts to fit a UNION at its own table", async () => {
    // ARRANGE
    const sql = "select id from member union all select id::bigint from team";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 2, unresolved: 0, undescribed: 0, mismatches: [] });
  });

  it("should count a reference the engine does not resolve", async () => {
    // ARRANGE
    const sql = "select public.member.id from public.member";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 0, unresolved: 1, undescribed: 0, mismatches: [] });
  });

  it("should count the references of a statement Postgres refuses", async () => {
    // ARRANGE
    const sql = "select id from member where missing = 1";

    // ACT
    const report = await runCheckReferences(sql);

    // ASSERT
    expect(report).toEqual({ checked: 0, unresolved: 0, undescribed: 2, mismatches: [] });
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
        return new ReferenceOriginReader(db, snapshot).checkReferences([{ id: "stmt", sql }]);
      },
    });

    // ASSERT
    expect(report).toEqual({
      checked: 1,
      unresolved: 0,
      undescribed: 0,
      mismatches: [
        "stmt: m.first_name at 7 resolves to public.member column 2, Postgres reads public.member column 3",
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
      return new ReferenceOriginReader(db, snapshot).checkReferences([{ id: "stmt", sql }]);
    },
  });
}
