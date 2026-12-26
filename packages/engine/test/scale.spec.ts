import { describe, expect, it } from "vitest";
import {
  OPTIONS,
  SNAPSHOT,
  OID,
  buildCatalog,
  buildColumn,
  buildComputedColumn,
  buildDescribedReply,
  buildFunctionRow,
  buildOperatorRow,
  buildRelation,
} from "../src/core/testing/catalog-fixture";
import { type CatalogSnapshot, createEngine, type DescribedColumn } from "../src";
import { ast } from "../src/core/ast";
import type { FunctionRow } from "../src/core/catalog";
import { parseTree, resolveAnalysis } from "../src/core/testing/engine";

const MEMBERS = "SELECT m.id FROM member m";

describe("analysis work", () => {
  it("should scale linearly with the depth of nested JSON constructors", () => {
    // ACT
    const small = countNestedReads(100);
    const large = countNestedReads(200);

    // ASSERT
    expect(large).toBeLessThanOrEqual(2.1 * small);
  });

  it("should scale linearly with the number of report steps", () => {
    // ACT
    const small = countReportReads(30);
    const large = countReportReads(60);

    // ASSERT
    expect(large).toBeLessThanOrEqual(2 * small);
  });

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

  it("should find every operator of a sum of 3000 terms", () => {
    // ARRANGE
    const tree = parseTree(`SELECT ${Array(3000).fill("1").join(" + ")}`);

    // ACT
    const operators = ast.collectNodes(tree, "A_Expr");

    // ASSERT
    expect(operators).toHaveLength(2999);
  });

  it("should scale linearly with the depth of views that each read the one below twice", () => {
    // ACT
    const small = countTableReads(4);
    const large = countTableReads(8);

    // ASSERT
    expect(large).toBeLessThanOrEqual(2 * small);
  });

  it("should scale linearly with SQL functions that each call the one below twice", () => {
    // ACT
    const small = countFunctionReads("SELECT x FROM layer_10(1)", buildSetLayers(10));
    const large = countFunctionReads("SELECT x FROM layer_20(1)", buildSetLayers(20));

    // ASSERT
    expect(large).toBeLessThanOrEqual(2.1 * small);
  });

  it("should scale linearly with SQL functions that each return the one below twice", () => {
    // ACT
    const small = countFunctionReads("SELECT layer_10(1) AS x", buildValueLayers(10));
    const large = countFunctionReads("SELECT layer_20(1) AS x", buildValueLayers(20));

    // ASSERT
    expect(large).toBeLessThanOrEqual(2.1 * small);
  });

  it("should scale linearly with SQL functions that each call both functions below", () => {
    // ACT
    const small = countFunctionReads("SELECT layer_10(1) AS x", buildPairedLayers(5));
    const large = countFunctionReads("SELECT layer_20(1) AS x", buildPairedLayers(10));

    // ASSERT
    expect(large).toBeLessThanOrEqual(2.1 * small);
  });

  it.each([
    ["EXISTS in WHERE", (query: string) => `${MEMBERS} WHERE m.id > 0 AND EXISTS (${query})`],
    ["EXISTS in ON", (query: string) => `${MEMBERS} JOIN team t ON m.id > 0 AND EXISTS (${query})`],
    ["a compared value in WHERE", (query: string) => `${MEMBERS} WHERE m.id = (${query})`],
    ["a compared value in ON", (query: string) => `${MEMBERS} JOIN team t ON m.id = (${query})`],
    [
      "a selected value",
      (query: string) => `SELECT (${MEMBERS} WHERE m.id = (${query})) AS id FROM member m`,
    ],
    [
      "a selected IN test",
      (query: string) => `SELECT (m.id > 0 AND m.id IN (${query}))::int AS id FROM member m`,
    ],
  ])("should scale linearly with the depth of subqueries nested as %s", (_, nest) => {
    // ACT
    const small = countSubqueryReads(4, nest);
    const large = countSubqueryReads(8, nest);

    // ASSERT
    expect(large).toBeLessThanOrEqual(2.1 * small);
  });

  it("should keep one copy of a literal that each WITH query reads twice", () => {
    // ARRANGE
    const main = buildDescribedReply(buildComputedColumn("value", OID.text));

    // ACT
    const analysis = resolveAnalysis({ sql: buildLiteralChain(12), main });

    // ASSERT
    expect(analysis.columns).toMatchObject([{ type: { kind: "literal", value: "x" } }]);
  });
});

function countNestedReads(depth: number) {
  const sql = `SELECT ${buildNestedObject(depth)} AS c0 FROM member m`;
  return countArgumentReads(sql, [buildComputedColumn("c0", OID.json)]);
}

function countReportReads(width: number) {
  const columns = Array.from({ length: width }, (_, index) => {
    return buildComputedColumn(`c${index}`, OID.text);
  });

  return countArgumentReads(buildLongReport(width), columns);
}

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
  readonly snapshot?: CatalogSnapshot;
}

function countReads({ sql, columns, read, snapshot = SNAPSHOT }: CountReadsOptions) {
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
    snapshot,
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

function countSubqueryReads(depth: number, nest: (query: string) => string) {
  const sql = Array.from({ length: depth }).reduce<string>(nest, `${MEMBERS} WHERE m.id = 1`);
  const equals = { name: "=", schema: "public", left: OID.text, right: OID.text, result: OID.bool };

  return countReads({
    sql,
    columns: [buildComputedColumn("id", OID.int4)],
    read: "lexpr",
    snapshot: buildCatalog({ operators: [buildOperatorRow({ ...equals, oid: 73_000 })] }),
  });
}

function countTableReads(depth: number) {
  const id = buildColumn({ number: 1, name: "id", typeOid: OID.int4 });
  let reads = 0;

  const table = Object.defineProperty(
    buildRelation({ oid: 71_000, name: "layer_0", columns: [id] }),
    "columns",
    {
      get() {
        reads++;
        return [id];
      },
    },
  );

  const views = Array.from({ length: depth }, (_, index) => {
    return buildRelation({
      oid: 71_001 + index,
      name: `layer_${index + 1}`,
      columns: [id],
      overrides: {
        kind: "view",
        viewDefinition: `SELECT a.id FROM layer_${index} a JOIN layer_${index} b ON b.id = a.id`,
      },
    });
  });

  const analysis = resolveAnalysis({
    sql: `SELECT id FROM layer_${depth}`,
    main: buildDescribedReply(buildComputedColumn("id", OID.int4)),
    settings: { snapshot: buildCatalog({ relations: [table, ...views] }) },
  });

  expect(analysis.columns).toHaveLength(1);
  expect(reads).toBeGreaterThan(0);
  return reads;
}

function countFunctionReads(sql: string, functions: readonly FunctionRow[]) {
  const id = buildColumn({ number: 1, name: "id", typeOid: OID.int4 });
  let reads = 0;

  const table = Object.defineProperty(
    buildRelation({ oid: 72_000, name: "layer_member", columns: [id] }),
    "columns",
    {
      get() {
        reads++;
        return [id];
      },
    },
  );

  const analysis = resolveAnalysis({
    sql,
    main: buildDescribedReply(buildComputedColumn("x", OID.int4)),
    settings: { snapshot: buildCatalog({ relations: [table], functions }) },
  });

  expect(analysis.columns).toMatchObject([{ nullability: { kind: "nonnull" } }]);
  return reads;
}

function buildSetLayers(depth: number) {
  return Array.from({ length: depth + 1 }, (_, index) => {
    const below = `layer_${index - 1}`;
    const read = `SELECT a.x FROM ${below}(p) a, ${below}(p) b`;
    const sql = index === 0 ? "SELECT id AS x FROM layer_member WHERE id > p" : read;
    return { ...buildLayer(index, sql), returnsSet: true };
  });
}

function buildValueLayers(depth: number) {
  return Array.from({ length: depth + 1 }, (_, index) => {
    const below = `layer_${index - 1}`;
    const read = `SELECT coalesce(${below}(p), ${below}(coalesce(p, 1)))`;
    return buildLayer(index, index === 0 ? "SELECT count(id)::int4 FROM layer_member" : read);
  });
}

function buildPairedLayers(depth: number) {
  return Array.from({ length: 2 * depth + 2 }, (_, index) => {
    const below = index - (index % 2) - 2;
    const read = `SELECT coalesce(layer_${below}(p), layer_${below + 1}(p))`;
    return buildLayer(index, below < 0 ? "SELECT count(id)::int4 FROM layer_member" : read);
  });
}

function buildLayer(index: number, sql: string): FunctionRow {
  return {
    ...buildFunctionRow({
      name: `layer_${index}`,
      schema: "public",
      oid: 72_001 + index,
      args: [OID.int4],
      result: OID.int4,
    }),
    resultColumns: ["x"],
    resultTypes: [OID.int4],
    body: {
      sql,
      atomic: false,
      strict: false,
      argNames: ["p"],
      argDefaults: null,
      searchPath: null,
      definer: null,
    },
  };
}

function buildNestedObject(depth: number): string {
  return Array.from({ length: depth }).reduce<string>(
    (inner, _, level) => `json_build_object('level', ${level}, 'next', ${inner})`,
    "m.nickname",
  );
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

function buildLiteralChain(length: number): string {
  const steps = Array.from({ length }, (_, index) => {
    const read = `SELECT value FROM step_${index}`;
    return `step_${index + 1} AS (SELECT (${read} UNION ALL ${read} LIMIT 1) AS value)`;
  });

  return `WITH step_0 AS (SELECT 'x' AS value), ${steps.join(",\n")}\nSELECT value FROM step_${length}`;
}

function buildLongReport(width: number): string {
  const steps = Array.from({ length: width }, (_, index) => {
    const source = index === 0 ? "member" : `step_${index - 1}`;
    return `step_${index} AS (SELECT s.id, s.first_name, s.nickname FROM ${source} s WHERE s.id > ${index})`;
  });

  const columns = Array.from({ length: width }, (_, index) => {
    return `coalesce(r${index}.nickname, upper(r${index}.first_name)) || '-' || lower(m.first_name) AS c${index}`;
  });

  const joins = Array.from({ length: width }, (_, index) => {
    return `LEFT JOIN step_${index} r${index} ON r${index}.id = m.id`;
  });

  return `WITH ${steps.join(",\n")}\nSELECT ${columns.join(",\n")}\nFROM member m\n${joins.join("\n")}`;
}
