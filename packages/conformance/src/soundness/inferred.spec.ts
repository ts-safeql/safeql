import type { TsType, UnitOutcome } from "@ts-safeql/engine";
import { describe, expect, it } from "vitest";
import { buildInferredColumns } from "./inferred.ts";

const number: TsType = { kind: "type", value: "number", type: "int4" };
const string: TsType = { kind: "type", value: "string", type: "text" };
const nullType: TsType = { kind: "type", value: "null", type: "null" };

describe("the inferred columns of an analysis whose types are unknown", () => {
  it("should hold the column to its rendered type", () => {
    // ARRANGE
    const rendered: TsType = { kind: "array", value: string };

    // ACT
    const column = buildColumn(1009, rendered);

    // ASSERT
    expect(column.type).toMatchObject({ kind: "array", elements: { kind: "nonnull" } });
  });

  it("should not type a column rendered any as non-null, since any admits null", () => {
    // ARRANGE
    const rendered: TsType = { kind: "type", value: "any", type: "any" };

    // ACT
    const column = buildColumn(25, rendered);

    // ASSERT
    expect(column.nullability.kind).toBe("nullable");
  });

  it("should infer a number literal even when the default render shows its base type", () => {
    // ARRANGE
    const one: TsType = { kind: "literal", value: "1", base: number };

    // ACT
    const column = buildColumn(23, one);

    // ASSERT
    expect(column.type).toMatchObject({ kind: "literal", value: 1 });
    expect(column.rendered).toEqual(number);
  });

  it("should hold a json column to the JSON shape of its rendered object", () => {
    // ARRANGE
    const object: TsType = {
      kind: "object",
      value: [["n", { kind: "union", value: [number, nullType] }]],
    };

    // ACT
    const column = buildColumn(3802, object);

    // ASSERT
    expect(column.type).toEqual({
      kind: "json",
      oid: 3802,
      shape: {
        kind: "object",
        fields: [
          {
            key: "n",
            shape: { kind: "leaf", leaf: "number" },
            nullability: { kind: "nullable", reason: { kind: "no-rule" } },
          },
        ],
      },
      domain: null,
    });
  });
});

function buildUnknownTypeOutcome(oid: number, rendered: TsType): UnitOutcome {
  return {
    id: "stmt",
    kind: "ok",
    analysis: {
      calls: [],
      kind: "select",
      columns: [
        {
          name: "v",
          type: { kind: "unknown", oid },
          nullability: {
            kind: "nonnull",
            proof: { kind: "rule", rule: "fixture-never-null", builtins: [] },
          },
          origin: null,
        },
      ],
      params: [],
      diagnostics: [],
      unreadViews: [],
    },
    rendered: { output: { kind: "object", value: [["v", rendered]] }, unknownColumns: [] },
  };
}

function buildColumn(oid: number, rendered: TsType) {
  const [column] = buildInferredColumns(buildUnknownTypeOutcome(oid, rendered));
  return column;
}
