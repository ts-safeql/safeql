import { describe, expect, it } from "vitest";
import { ExpectedResolvedTarget } from "../../utils/get-resolved-target-by-type-node";
import { ResolvedTarget } from "@ts-safeql/generate";
import {
  getResolvedTargetsEquality,
  getResolvedTargetComparableString,
  getResolvedTargetString,
} from "../check-sql.utils";

describe("check-sql.utils type comparison", () => {
  it.each([
    ["union", "Payload | Other", "(Payload | Other)[]"],
    ["intersection", "Payload & Other", "(Payload & Other)[]"],
    ["function", "() => Payload", "(() => Payload)[]"],
    ["keyof operator", "keyof Payload", "(keyof Payload)[]"],
    ["readonly array", "readonly string[]", "(readonly string[])[]"],
    ["conditional type", "T extends string ? A : B", "(T extends string ? A : B)[]"],
    ["nested template literal", "`a${`b<`}` | number", "(`a${`b<`}` | number)[]"],
    ["comment delimiter", "string /* < */ | number", "(string /* < */ | number)[]"],
    ["CR line comment", "string // c\r | number", "(string // c\r | number)[]"],
    ["line separator comment", "string // c\u2028 | number", "(string // c\u2028 | number)[]"],
    ["paragraph separator comment", "string // c\u2029 | number", "(string // c\u2029 | number)[]"],
    ["simple", "Payload", "Payload[]"],
    ["object with a union field", "{ field: number | string }", "{ field: number | string }[]"],
    ["generic with a union argument", "Box<number | string>", "Box<number | string>[]"],
    ["already grouped union", "(Payload | Other)", "(Payload | Other)[]"],
  ])("preserves grouping for %s array element overrides", (_name, value, expected) => {
    const target: ResolvedTarget = {
      kind: "array",
      value: { kind: "type", value, type: "jsonb" },
    };

    const options = {
      nullAsOptional: false,
      nullAsUndefined: false,
      inferLiterals: false,
    } as const;

    expect(getResolvedTargetString({ target, ...options })).toBe(expected);
    expect(getResolvedTargetComparableString({ target, ...options })).toBe(expected);
  });

  it("does not group a union after duplicate members collapse", () => {
    const target: ResolvedTarget = {
      kind: "array",
      value: {
        kind: "union",
        value: [
          { kind: "type", value: "string", type: "text" },
          { kind: "type", value: "string", type: "text" },
        ],
      },
    };

    const options = {
      nullAsOptional: false,
      nullAsUndefined: false,
      inferLiterals: false,
    } as const;

    expect(getResolvedTargetString({ target, ...options })).toBe("string[]");
    expect(getResolvedTargetComparableString({ target, ...options })).toBe("string[]");
  });

  it("keeps nullable simple and compound array overrides grouped", () => {
    const nullableArray = (value: string): ResolvedTarget => ({
      kind: "union",
      value: [
        {
          kind: "array",
          value: { kind: "type", value, type: "jsonb" },
        },
        { kind: "type", value: "null", type: "null" },
      ],
    });

    const options = {
      nullAsOptional: false,
      nullAsUndefined: false,
      inferLiterals: false,
    } as const;

    expect(getResolvedTargetString({ target: nullableArray("Payload"), ...options })).toBe(
      "Payload[] | null",
    );
    expect(getResolvedTargetString({ target: nullableArray("A | B"), ...options })).toBe(
      "(A | B)[] | null",
    );
  });

  it("considers both expected and generated unknown as equal", () => {
    const result = getResolvedTargetsEquality({
      expected: null,
      generated: null,
      nullAsOptional: false,
      nullAsUndefined: false,
      inferLiterals: false,
    });

    expect(result).toEqual({
      isEqual: true,
      expected: null,
      generated: null,
    });
  });

  it("returns false when one side is missing", () => {
    const expected: ExpectedResolvedTarget = {
      kind: "type",
      value: "number",
    };

    const generated: ResolvedTarget = {
      kind: "type",
      value: "number",
      type: "number",
    };

    expect(
      getResolvedTargetsEquality({
        expected,
        generated: null,
        nullAsOptional: false,
        nullAsUndefined: false,
        inferLiterals: false,
      }).isEqual,
    ).toBe(false);

    expect(
      getResolvedTargetsEquality({
        expected: null,
        generated,
        nullAsOptional: false,
        nullAsUndefined: false,
        inferLiterals: false,
      }).isEqual,
    ).toBe(false);
  });

  it("normalizes object properties before comparison", () => {
    const expected: ExpectedResolvedTarget = {
      kind: "object",
      value: [["id", { kind: "type", value: "number" }]],
    };

    const generated: ResolvedTarget = {
      kind: "object",
      value: [["id", { kind: "type", value: "number", type: "number" }]],
    };

    expect(
      getResolvedTargetsEquality({
        expected,
        generated,
        nullAsOptional: false,
        nullAsUndefined: false,
        inferLiterals: false,
      }),
    ).toMatchObject({
      isEqual: true,
    });
  });

  it("applies transform before comparing generated vs expected", () => {
    const expected: ExpectedResolvedTarget = {
      kind: "type",
      value: "string",
    };

    const generated: ResolvedTarget = {
      kind: "type",
      value: "text",
      type: "text",
    };

    const transformed = getResolvedTargetsEquality({
      expected,
      generated,
      nullAsOptional: false,
      nullAsUndefined: false,
      inferLiterals: false,
      transform: [["text", "string"]],
    });

    expect(transformed).toMatchObject({ isEqual: true });
    expect(
      getResolvedTargetComparableString({
        target: transformed.expected!,
        nullAsOptional: false,
        nullAsUndefined: false,
        inferLiterals: false,
      }),
    ).toBe("string");
  });

  it("returns deterministic stringified types for array/object comparisons", () => {
    const expected: ExpectedResolvedTarget = {
      kind: "array",
      value: { kind: "type", value: "number" },
    };

    const generated: ResolvedTarget = {
      kind: "array",
      value: { kind: "type", value: "number", type: "number" },
    };

    expect(
      getResolvedTargetComparableString({
        target: expected,
        nullAsOptional: false,
        nullAsUndefined: false,
        inferLiterals: false,
      }),
    ).toBe("number[]");
    expect(
      getResolvedTargetComparableString({
        target: generated,
        nullAsOptional: false,
        nullAsUndefined: false,
        inferLiterals: false,
      }),
    ).toBe("number[]");
  });

  it("treats `any` nested in a literal base as compatible", () => {
    const expected: ExpectedResolvedTarget = {
      kind: "literal",
      value: '"a"',
      base: { kind: "type", value: "any" },
    };

    const generated: ResolvedTarget = {
      kind: "literal",
      value: '"a"',
      base: { kind: "type", value: "string", type: "string" },
    };

    expect(
      getResolvedTargetsEquality({
        expected,
        generated,
        nullAsOptional: false,
        nullAsUndefined: false,
        inferLiterals: false,
      }),
    ).toMatchObject({ isEqual: true });
  });

  it("treats a union containing `any` as `any`, since TypeScript collapses `any | T` to `any`", () => {
    const expected: ExpectedResolvedTarget = { kind: "type", value: "string" };

    const generated: ResolvedTarget = {
      kind: "union",
      value: [
        { kind: "type", value: "any", type: "jsonb" },
        { kind: "type", value: "null", type: "null" },
      ],
    };

    expect(
      getResolvedTargetsEquality({
        expected,
        generated,
        nullAsOptional: false,
        nullAsUndefined: false,
        inferLiterals: false,
      }),
    ).toMatchObject({ isEqual: true });
  });

  it("still reports a mismatched union member next to a member containing `any`", () => {
    const expected: ExpectedResolvedTarget = {
      kind: "union",
      value: [
        {
          kind: "array",
          value: { kind: "object", value: [["data", { kind: "type", value: "string" }]] },
        },
        { kind: "type", value: "number" },
      ],
    };

    const generated: ResolvedTarget = {
      kind: "union",
      value: [
        {
          kind: "array",
          value: {
            kind: "object",
            value: [["data", { kind: "type", value: "any", type: "jsonb" }]],
          },
        },
        { kind: "type", value: "null", type: "null" },
      ],
    };

    expect(
      getResolvedTargetsEquality({
        expected,
        generated,
        nullAsOptional: false,
        nullAsUndefined: false,
        inferLiterals: false,
      }),
    ).toMatchObject({ isEqual: false });
  });

  it("returns the original targets, not the `any`-normalized ones, for the error message", () => {
    const expected: ExpectedResolvedTarget = { kind: "type", value: "string" };
    const generated: ResolvedTarget = { kind: "type", value: "any", type: "jsonb" };

    const result = getResolvedTargetsEquality({
      expected,
      generated,
      nullAsOptional: false,
      nullAsUndefined: false,
      inferLiterals: false,
    });

    expect(result.isEqual).toBe(true);
    expect(result.expected).toBe(expected);
    expect(result.generated).toBe(generated);
  });
});
