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

type BuildColumnOptions = { type: SqlType; nullability?: Nullability; rendered?: TsType | null };

function buildColumn({ type, nullability = PROVEN, rendered = null }: BuildColumnOptions) {
  const column: InferredColumn = { name: "v", nullability, type, rendered };
  return column;
}

type BuildCellOptions = { text: string | null; decoded?: unknown; delimiter?: string };

function buildCell({ text, decoded = text, delimiter = "," }: BuildCellOptions): Cell {
  return { text, decoded, delimiter };
}
