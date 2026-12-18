import { describe, expect, it } from "vitest";
import type { Column } from "../src/index";
import { OID, buildComputedColumn, buildDescribedReply } from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

describe("set operations", () => {
  it("should keep literals from all three UNION ALL branches", () => {
    // ARRANGE
    const prefix = "select 'a' as v union all select 'b' union all select";

    // ACT
    const literals = resolveColumn(`${prefix} 'c'`);
    const mixed = resolveColumn(`${prefix} first_name from member`);

    // ASSERT
    expect(literals.type).toMatchObject({
      kind: "union",
      members: [{ value: "a" }, { value: "b" }, { value: "c" }],
    });

    expect(mixed.type).toMatchObject({ kind: "scalar", name: "text" });
    expect(mixed.nullability.kind).toBe("nonnull");
  });
});

function resolveColumn(sql: string): Column {
  const [column] =
    resolveAnalysis({ sql, main: buildDescribedReply(buildComputedColumn("v", OID.text)) })
      .columns ?? [];

  return column;
}
