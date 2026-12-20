import { describe, expect, it } from "vitest";
import type { CatalogForeignKey, CatalogRelation, CatalogSnapshot } from "../src/index";
import {
  OID,
  SNAPSHOT,
  buildCatalog,
  buildComputedColumn,
  buildDescribedReply,
  buildOperatorRow,
} from "../src/core/testing/catalog-fixture";
import { resolveAnalysis, resolveNullabilities } from "../src/core/testing/engine";

const LEFT_JOINED = "select t.id from member m left join team t on t.id = m.id";

const SAME_ROWS = "with c as (select id, 'v' as v from member)";

const MERGED =
  "with a as (select first_name as n from member), b as (select first_name || '' as n from member)";

describe("join nullability", () => {
  it("should cite the outer join as kept when a non-null joined column keeps its row", () => {
    // ARRANGE
    const queries = [
      "select m.first_name from team t left join member m on m.id = t.id where m.id > 0",
      "select m.first_name from team t left join member m on m.id = t.id where m.nickname is not null",
    ];

    // ACT
    const proofs = queries.map((sql) => {
      const main = buildDescribedReply(buildComputedColumn("first_name", OID.text));
      const [column] = resolveAnalysis({ sql, main }).columns ?? [];
      return column?.nullability;
    });

    // ASSERT
    expect(proofs).toEqual(
      [[{ location: 77, id: null }], []].map((builtins) => ({
        kind: "nonnull",
        proof: {
          kind: "narrowed",
          rule: "outer-join-keeps-every-row",
          by: "outer-join",
          builtins,
        },
      })),
    );
  });

  it("should keep only a FULL JOIN's right side nulled when the WHERE tests the left", () => {
    // ARRANGE
    const sql = "select m.id, t.id from member m full join team t on t.id = m.id where m.id > 0";

    // ACT
    const result = resolveNullabilities({ sql, names: ["mid", "tid"] });

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable"]);
  });

  it("should miss the left row through a WITH query that can drop or multiply rows", () => {
    // ARRANGE
    const ctes = [
      "with c as (select id, 'v' as v from member where id > 1)",
      "with c as (select id, 'v' as v from member limit 1)",
      "with c as (select distinct id, 'v' as v from member)",
      "with c as (select id, 'v' as v from member group by id)",
      "with c as (select id, 'v' as v from member for update skip locked)",
      "with c as (select id, 'v' as v from member tablesample system (1))",
      "with c as (select id, 'v' as v from member union all select id, 'v' from member)",
      "with c as (select id, generate_series(1, 0) as v from member)",
      "with c as (select m.id, 'v' as v from member m join team t on t.id = m.id)",
      "with c as (select id, 'v' as v from only member)",
    ];

    // ACT
    const result = ctes.map((cte) => {
      return resolveNullabilities({
        sql: `${cte} select c.v from member m left join c using (id)`,
        names: ["v"],
      });
    });

    // ASSERT
    expect(result).toEqual(Array.from({ length: 10 }, () => ["nullable"]));
  });

  it("should not treat different columns or the right side with itself as a self-join", () => {
    // ARRANGE
    const queries = [
      `${SAME_ROWS} select c.v from team t left join c on c.id = t.id`,
      "select b.first_name from member a left join member b on b.id = b.id",
      "select b.first_name from member a left join member b on a.id = a.id",
      "select b.first_name from member a left join member b on b.id = a.id and b.first_name = 'x'",
      "select b.first_name from member a left join member b tablesample system (1) on b.id = a.id",
      "select b.first_name from member a left join only member b on b.id = a.id",
    ];

    // ACT
    const result = queries.map((sql) => resolveNullabilities({ sql, names: ["first_name"] }));

    // ASSERT
    expect(result).toEqual(Array.from({ length: 6 }, () => ["nullable"]));
  });

  it("should type the column an inner USING or NATURAL join merges as non-null", () => {
    // ARRANGE
    const queries = [
      `${MERGED} select n from a join b using (n)`,
      `${MERGED} select n from a natural join b`,
      `${MERGED} select n from team left join (a join b using (n)) on true`,
      `${MERGED} select n from a left join b using (n)`,
    ];

    // ACT
    const result = queries.map((sql) => resolveNullabilities({ sql, names: ["n"] }));

    // ASSERT
    expect(result).toEqual([["nonnull"], ["nonnull"], ["nullable"], ["nullable"]]);
  });

  it("should leave the USING columns nullable under a user-defined = operator", () => {
    // ARRANGE
    const equals = buildOperatorRow({
      name: "=",
      schema: "public",
      oid: 70_000,
      left: OID.text,
      right: OID.text,
      result: OID.bool,
    });

    const snapshot = buildCatalog({ operators: [equals] });

    const queries = [
      `${MERGED} select n from a join b using (n)`,
      "select a.nickname from member a join member b using (nickname)",
    ];

    // ACT
    const result = queries.map((sql) => resolveNullabilities({ sql, names: ["n"], snapshot }));

    // ASSERT
    expect(result).toEqual([["nullable"], ["nullable"]]);
  });

  it("should scan none of the referenced rows through ONLY a partitioned table", () => {
    // ARRANGE
    const snapshot = buildReferencingTeam({ columns: [1], teamKind: "partitioned" });

    const queries = [LEFT_JOINED, "select t.id from member m left join only team t on t.id = m.id"];

    // ACT
    const result = queries.map((sql) => resolveNullabilities({ sql, names: ["id"], snapshot }));

    // ASSERT
    expect(result).toEqual([["nonnull"], ["nullable"]]);
  });

  it("should leave the LEFT JOIN nullable under NOT EXISTS or an aggregate EXISTS", () => {
    // ARRANGE
    const queries = [
      `${LEFT_JOINED} where not exists (select 1 from team u where u.id = t.id)`,
      `${LEFT_JOINED} where exists (select count(*) from team u where u.id = t.id)`,
      `${LEFT_JOINED} where exists (select 1 from team u where u.id = t.id group by u.id having true)`,
    ];

    // ACT
    const result = queries.map((sql) => resolveNullabilities({ sql, names: ["id"] }));

    // ASSERT
    expect(result).toEqual(Array.from({ length: 3 }, () => ["nullable"]));
  });

  it("should find no row for a foreign key read through a WITH query that computes it", () => {
    // ARRANGE
    const snapshot = buildReferencingTeam({ columns: [1] });

    // ACT
    const result = resolveNullabilities({
      sql: "with c as (select id + 1 as id from member) select t.id from c left join team t using (id)",
      names: ["id"],
      snapshot,
    });

    // ASSERT
    expect(result).toEqual(["nullable"]);
  });
});

interface BuildReferencingTeamOptions {
  columns: readonly number[];
  teamKind?: CatalogRelation["kind"];
}

function buildReferencingTeam({ columns, teamKind }: BuildReferencingTeamOptions): CatalogSnapshot {
  const [member, teamRelation] = [OID.member, OID.team].map((oid) => SNAPSHOT.relations.get(oid));

  if (!member || !teamRelation) {
    throw new Error("the fixture has member and team");
  }

  const foreignKeys = columns.map((column): CatalogForeignKey => ({
    column,
    references: OID.team,
    referencedColumn: 1,
  }));

  return buildCatalog({
    relations: [
      { ...member, foreignKeys },
      { ...teamRelation, kind: teamKind ?? teamRelation.kind },
    ],
  });
}
