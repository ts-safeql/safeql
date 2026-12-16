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

  it("should scale linearly with the number of operators in an expression", () => {
    // ACT
    const small = countOperatorReads(100);
    const large = countOperatorReads(200);

    // ASSERT
    expect(large).toBeLessThanOrEqual(2.1 * small);
  });
});

function countChainReads(length: number) {
  return countArgumentReads(buildChain(length), [buildComputedColumn("list", OID.textArray)]);
}

function countArgumentReads(sql: string, columns: DescribedColumn[]) {
  return countReads({ sql, columns, read: "args" });
}

interface CountReadsOptions {
  readonly sql: string;
  readonly columns: DescribedColumn[];
  readonly read: "args" | "lexpr";
}

function countReads({ sql, columns, read }: CountReadsOptions) {
  const tree = parseTree(sql);
  const nodes = ast.collectNodes(tree, read === "args" ? "FuncCall" : "A_Expr");
  let reads = 0;

  for (const node of nodes) {
    const value = Reflect.get(node, read);

    Object.defineProperty(node, read, {
      get() {
        reads++;
        return value;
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

function countOperatorReads(length: number) {
  const sql = `SELECT jsonb_build_object('a', ${Array(length).fill("m.id").join(" + ")}) AS c0 FROM member m`;
  return countReads({ sql, columns: [buildComputedColumn("c0", OID.json)], read: "lexpr" });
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
