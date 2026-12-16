import type { Nullability, SqlType, TsType } from "@ts-safeql/engine";
import { expect, it } from "vitest";
import { type Cell, checkCell } from "./check.ts";
import type { InferredColumn } from "./inferred.ts";

const PROVEN: Nullability = {
  kind: "nonnull",
  proof: { kind: "rule", rule: "test-never-null", builtins: [] },
};

const TEXT: SqlType = { kind: "scalar", oid: 25, name: "text", domain: null };

it("should show a long value cut short and a bigint as text in a finding", () => {
  // ARRANGE
  const rendered: TsType = { kind: "type", value: "string", type: "text" };

  // ACT
  const [long] = checkCell({
    column: buildColumn({ type: TEXT, nullability: PROVEN, rendered }),
    cell: buildCell({ text: "x", decoded: ["y".repeat(500)] }),
  });

  const [big] = checkCell({
    column: buildColumn({ type: TEXT, nullability: PROVEN, rendered }),
    cell: buildCell({ text: "1", decoded: 1n }),
  });

  // ASSERT
  expect(long.message.length).toBeLessThan(260);
  expect(big.message).toContain('"1n"');
});

it("should refuse a null or a missing field in the objects of an array", () => {
  // ARRANGE
  const column = buildArrayColumn({ kind: "object", value: [["id", NUMBER]] });

  // ACT
  const checks = [{ id: 1 }, { id: null }, {}].map((item) => {
    return checkCell({ column, cell: buildCell({ text: "{}", decoded: [item] }) }).length;
  });

  // ASSERT
  expect(checks).toEqual([0, 1, 1]);
});

it("should accept a missing optional field", () => {
  // ARRANGE
  const column = buildArrayColumn({ kind: "object", value: [["id", NUMBER, true]] });

  // ACT
  const findings = checkCell({ column, cell: buildCell({ text: "{}", decoded: [{}] }) });

  // ASSERT
  expect(findings).toEqual([]);
});

it("should compare an array element with its label, quotes and backslashes included", () => {
  // ARRANGE
  const column = buildArrayColumn({ kind: "literal", value: "'it\\'s \\\\'", base: STRING });

  // ACT
  const checks = ["it's \\", "its"].map((item) => {
    return checkCell({ column, cell: buildCell({ text: "{}", decoded: [item] }) }).length;
  });

  // ASSERT
  expect(checks).toEqual([0, 1]);
});

it("should read only a bare NULL as a NULL element", () => {
  // ARRANGE
  const column = buildArrayColumn(STRING);

  // ACT
  const checks = ["{NULL}", '{"NULL"}', "{\u00a0NULL}"].map((text) => {
    return checkCell({ column, cell: buildCell({ text, decoded: [] }) }).length;
  });

  // ASSERT
  expect(checks).toEqual([1, 0, 0]);
});

const STRING: TsType = { kind: "type", value: "string", type: "text" };
const NUMBER: TsType = { kind: "type", value: "number", type: "int4" };

function buildArrayColumn(element: TsType): InferredColumn {
  const type: SqlType = { kind: "array", oid: 1009, element: TEXT, elements: PROVEN, domain: null };
  return buildColumn({ type, rendered: { kind: "array", value: element } });
}

type BuildColumnOptions = { type: SqlType; nullability?: Nullability; rendered?: TsType | null };

function buildColumn({ type, nullability = PROVEN, rendered = null }: BuildColumnOptions) {
  const column: InferredColumn = { name: "v", nullability, type, rendered };
  return column;
}

type BuildCellOptions = { text: string | null; decoded?: unknown; delimiter?: string };

function buildCell({ text, decoded = text, delimiter = "," }: BuildCellOptions): Cell {
  return { text, decoded, delimiter };
}
