import { describe, expect, it } from "vitest";
import type { Column, Nullability } from "../src/index";
import { OID, buildComputedColumn, buildDescribedReply } from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

describe("aggregates", () => {
  it("should let GROUP BY, HAVING, LIMIT 0 or OFFSET leave a scalar subquery no row", () => {
    // ARRANGE
    const queries = [
      "select (select count(*) from team group by id) as v",
      "select (select count(*) from team having count(*) > 1) as v",
      "select (select count(*) from team limit 0) as v",
      "select (select count(*) from team offset 1) as v",
      "select (select count(*) from team limit $1) as v",
      "select (select count(*) from team limit 1 offset 0) as v",
      "select (select count(*) from team limit all) as v",
    ];

    // ACT
    const result = queries.map((sql) => resolveKind(sql));

    // ASSERT
    expect(result).toEqual([
      "nullable",
      "nullable",
      "nullable",
      "nullable",
      "nullable",
      "nonnull",
      "nonnull",
    ]);
  });

  it("should give an aggregate of a correlated scalar subquery to the query it reads", () => {
    // ARRANGE
    const queries = [
      "select max((select count(*) from team t where t.id = m.id)) as v from member m group by m.first_name",
      "select max((select count(*) from team t)) as v from member m group by m.first_name",
    ];

    // ACT
    const result = queries.map((sql) => resolveKind(sql));

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable"]);
  });
});

function resolveColumn(sql: string, typeOid: number): Column {
  const [column] =
    resolveAnalysis({ sql, main: buildDescribedReply(buildComputedColumn("v", typeOid)) })
      .columns ?? [];

  return column;
}

function resolveKind(sql: string): Nullability["kind"] {
  return resolveColumn(sql, OID.text).nullability.kind;
}
