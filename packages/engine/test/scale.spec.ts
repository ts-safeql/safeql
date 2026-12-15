import { describe, expect, it } from "vitest";
import {
  OPTIONS,
  SNAPSHOT,
  OID,
  buildComputedColumn,
  buildDescribedReply,
} from "../src/core/testing/catalog-fixture";
import { createEngine, type DescribedColumn } from "../src";
import { ast } from "../src/core/ast";
import { parseTree } from "../src/core/testing/engine";

describe("analysis work", () => {
  it("should scale linearly with WITH queries that each read the last one twice", () => {
    // ACT
    const small = countChainReads(6);
    const large = countChainReads(12);

    // ASSERT
    expect(large).toBeLessThanOrEqual(2.2 * small);
  });
});

function countChainReads(length: number) {
  return countArgumentReads(buildChain(length), [buildComputedColumn("list", OID.textArray)]);
}

function countArgumentReads(sql: string, columns: DescribedColumn[]) {
  const tree = parseTree(sql);
  let reads = 0;

  for (const call of ast.collectNodes(tree, "FuncCall")) {
    const args = call.args;

    Object.defineProperty(call, "args", {
      get() {
        reads++;
        return args;
      },
    });
  }

  const engine = createEngine({ parse: () => ({ ok: true, tree }) });
  const parsedUnit = engine.parseUnit({ id: "unit", sql, params: [], sourcemaps: [] });

  const analysis = engine.resolveAnalysis({
    parsedUnit,
    options: OPTIONS,
    snapshot: SNAPSHOT,
    replies: new Map([[`main:${sql}`, buildDescribedReply(...columns)]]),
  });

  expect(analysis.columns).toHaveLength(columns.length);
  expect(reads).toBeGreaterThan(0);
  return reads;
}

function buildChain(length: number): string {
  const steps = Array.from({ length }, (_, index) => {
    const last = `step_${index - 1}`;

    const list = `SELECT coalesce(array_cat(${last}.list, ${last}.list), ${last}.list) FROM ${last}`;

    const first = index === 0 ? "SELECT ARRAY[NULL::text]" : list;
    return `step_${index} (list) AS (${first} UNION ALL SELECT list FROM step_${index} WHERE false)`;
  });

  return `WITH RECURSIVE ${steps.join(",\n")}\nSELECT list FROM step_${length - 1}`;
}
