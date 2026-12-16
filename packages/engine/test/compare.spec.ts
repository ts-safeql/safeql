import { describe, expect, it } from "vitest";
import {
  AnnotationComparer,
  type ComparableType,
  type CompareOptions,
  type RowTypeOptions,
} from "../src/index";

const OPTIONS: CompareOptions = {
  nullAsOptional: false,
  nullAsUndefined: false,
  inferLiterals: false,
};

const NUMBER: ComparableType = { kind: "type", value: "number" };
const STRING: ComparableType = { kind: "type", value: "string" };
const NULL: ComparableType = { kind: "type", value: "null" };
const ANY: ComparableType = { kind: "type", value: "any" };

describe("AnnotationComparer", () => {
  it("should need no annotation for a query without columns", () => {
    // ARRANGE
    const actual = null;

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected: null,
      hasAnnotation: false,
    });

    // ASSERT
    expect(comparison).toEqual({ kind: "equal" });
  });

  it("should fix a missing annotation with the rendered row type", () => {
    // ARRANGE
    const actual = buildRow(["id", NUMBER]);

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected: null,
      hasAnnotation: false,
    });

    // ASSERT
    expect(comparison).toEqual({ kind: "missing", fixText: "{ id: number }" });
  });

  it("should report an annotation the source adapter cannot read as unsupported", () => {
    // ARRANGE
    const actual = buildRow(["id", NUMBER]);

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected: null,
      hasAnnotation: true,
    });

    // ASSERT
    expect(comparison).toEqual({ kind: "unsupported-annotation" });
  });

  it("should remove the annotation on a query without columns by its fix", () => {
    // ARRANGE
    const expected = buildRow(["id", NUMBER]);

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual: null,
      expected,
      hasAnnotation: true,
    });

    // ASSERT
    expect(comparison).toEqual({
      kind: "different",
      expectedText: "{ id: number }",
      actualText: "No result columns",
      fixText: "",
    });
  });

  it("should compare object properties regardless of their order", () => {
    // ARRANGE
    const actual = buildRow(["id", NUMBER], ["name", STRING]);
    const expected = buildRow(["name", STRING], ["id", NUMBER]);

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected,
      hasAnnotation: true,
    });

    // ASSERT
    expect(comparison.kind).toBe("equal");
  });

  it("should apply the transform to the rendered type before comparing it", () => {
    // ARRANGE
    const actual: ComparableType = { kind: "type", value: "text" };
    const options = { ...OPTIONS, transform: [["text", "string"]] } as const;

    // ACT
    const comparison = new AnnotationComparer(options).compare({
      actual,
      expected: STRING,
      hasAnnotation: true,
    });

    // ASSERT
    expect(comparison.kind).toBe("equal");
  });

  it("should wrap the rendered type in a template transform", () => {
    // ARRANGE
    const options = { ...OPTIONS, transform: "{type}[]" };

    // ACT
    const comparison = new AnnotationComparer(options).compare({
      actual: buildRow(["id", NUMBER]),
      expected: null,
      hasAnnotation: false,
    });

    // ASSERT
    expect(comparison).toEqual({ kind: "missing", fixText: "{ id: number }[]" });
  });

  it("should keep a dollar sign in a column name when wrapping in a template transform", () => {
    // ARRANGE
    const options = { ...OPTIONS, transform: "{type}[]" };

    // ACT
    const comparison = new AnnotationComparer(options).compare({
      actual: buildRow(["a$", NUMBER]),
      expected: null,
      hasAnnotation: false,
    });

    // ASSERT
    expect(comparison).toEqual({ kind: "missing", fixText: "{ 'a$': number }[]" });
  });

  it("should keep the array syntax as written when comparing", () => {
    // ARRANGE
    const syntaxes = ["array-type", "type-reference"] as const;

    // ACT
    const texts = syntaxes.map((syntax) => {
      return new AnnotationComparer(OPTIONS).toComparableText({
        kind: "array",
        value: NUMBER,
        syntax,
      });
    });

    // ASSERT
    expect(texts).toEqual(["number[]", "Array<number>"]);
  });

  it("should match the literal of any base to any nested in a literal base", () => {
    // ARRANGE
    const expected: ComparableType = { kind: "literal", value: '"a"', base: ANY };
    const actual: ComparableType = { kind: "literal", value: '"a"', base: STRING };

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected,
      hasAnnotation: true,
    });

    // ASSERT
    expect(comparison.kind).toBe("equal");
  });

  it("should treat a union containing any as any, as TypeScript collapses any | T", () => {
    // ARRANGE
    const actual: ComparableType = { kind: "union", value: [ANY, NULL] };

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected: STRING,
      hasAnnotation: true,
    });

    // ASSERT
    expect(comparison.kind).toBe("equal");
  });

  it("should report a mismatched union member next to a member containing any", () => {
    // ARRANGE
    const expected: ComparableType = {
      kind: "union",
      value: [{ kind: "array", value: buildRow(["data", STRING]) }, NUMBER],
    };

    const actual: ComparableType = {
      kind: "union",
      value: [{ kind: "array", value: buildRow(["data", ANY]) }, NULL],
    };

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected,
      hasAnnotation: true,
    });

    // ASSERT
    expect(comparison.kind).toBe("different");
  });

  it("should show the types as written in the expected and actual texts", () => {
    // ARRANGE
    const actual = buildRow(["data", ANY]);
    const expected = buildRow(["data", NUMBER], ["x", STRING]);

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected,
      hasAnnotation: true,
    });

    // ASSERT
    expect(comparison).toMatchObject({
      expectedText: "{ data: number; x: string }",
      actualText: "{ data: any }",
    });
  });

  it("should mark only nullable columns optional under nullAsOptional", () => {
    // ARRANGE
    const actual = buildRow(
      ["id", NUMBER],
      ["middle_name", { kind: "union", value: [STRING, NULL] }],
    );

    const options = { ...OPTIONS, nullAsOptional: true, nullAsUndefined: true };

    // ACT
    const comparison = new AnnotationComparer(options).compare({
      actual,
      expected: null,
      hasAnnotation: false,
    });

    // ASSERT
    expect(comparison).toEqual({
      kind: "missing",
      fixText: "{ id: number; middle_name?: string | undefined }",
    });
  });

  it("should render a JSON key marked optional as optional without nullAsOptional", () => {
    // ARRANGE
    const actual = buildRow(["id", NUMBER, true]);

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected: null,
      hasAnnotation: false,
    });

    // ASSERT
    expect(comparison).toEqual({ kind: "missing", fixText: "{ id?: number }" });
  });

  it("should quote a key with characters between Z and a in ASCII in the fix", () => {
    // ARRANGE
    const actual = buildRow(["tags[first]", STRING], ["a^b", NUMBER]);

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected: null,
      hasAnnotation: false,
    });

    // ASSERT
    expect(comparison).toEqual({
      kind: "missing",
      fixText: "{ 'tags[first]': string; 'a^b': number }",
    });
  });

  it("should leave a key with a digit after its first character bare in the fix", () => {
    // ARRANGE
    const actual = buildRow(["p90", NUMBER], ["2nd", STRING]);

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected: null,
      hasAnnotation: false,
    });

    // ASSERT
    expect(comparison).toEqual({ kind: "missing", fixText: "{ p90: number; '2nd': string }" });
  });

  it("should escape a quote or backslash in a key in the fix", () => {
    // ARRANGE
    const actual = buildRow(["it's", STRING], ["a\\b", NUMBER]);

    // ACT
    const comparison = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected: null,
      hasAnnotation: false,
    });

    // ASSERT
    expect(comparison).toEqual({
      kind: "missing",
      fixText: "{ 'it\\'s': string; 'a\\\\b': number }",
    });
  });

  const callback = { kind: "type", value: "() => number", opaque: true } as const;
  const callbackRow = buildRow(["fn", callback], ["id", NUMBER]);
  const xy = buildRow(["x", NUMBER], ["y", NUMBER]);
  const yes = buildType("true");
  const no = buildType("false");
  const boolean = buildType("boolean");
  const record = buildType("Record<string, number>");
  const opaqueRecord = { ...record, opaque: true } as const;

  const cases: {
    name: string;
    actual: ComparableType;
    expected: ComparableType;
    options?: Partial<RowTypeOptions>;
    result: "equal" | "different";
  }[] = [
    {
      name: "reject a transform that ends in an operator against a wildcard",
      actual: buildRow(["id", NUMBER]),
      expected: ANY,
      options: { transform: "{type} &" },
      result: "different",
    },
    {
      name: "tell an escaped single quote from a double quote after a transform",
      actual: { kind: "literal", value: "'it\\'s'", base: STRING },
      expected: { kind: "literal", value: `'it"s'`, base: STRING },
      options: { transform: [], inferLiterals: true },
      result: "different",
    },
    {
      name: "keep a column name containing field separators intact",
      actual: buildRow(["x: string; y", NUMBER]),
      expected: buildRow(["x", STRING], ["y", NUMBER]),
      result: "different",
    },
    {
      name: "match any inside a row after the array template",
      actual: buildRow(["a", NUMBER]),
      expected: buildArray(buildRow(["a", ANY])),
      options: { transform: "{type}[]" },
      result: "equal",
    },
    {
      name: "compare reordered union members with nested wildcards",
      actual: buildUnion(buildRow(["a", NUMBER]), buildRow(["b", STRING])),
      expected: buildUnion(buildRow(["b", STRING]), buildRow(["a", ANY])),
      result: "equal",
    },
    {
      name: "accept its own optional fix for a nullable any",
      actual: buildRow(["x", buildUnion(ANY, NULL)]),
      expected: buildRow(["x", buildUnion(ANY, NULL), true]),
      options: { nullAsOptional: true },
      result: "equal",
    },
    {
      name: "run a replacement against display spacing",
      actual: xy,
      expected: buildRow(["x", NUMBER], ["z", NUMBER]),
      options: { transform: [["; y", "; z"]] },
      result: "equal",
    },
    {
      name: "normalize both boolean literals",
      actual: boolean,
      expected: buildUnion(no, yes),
      result: "equal",
    },
    {
      name: "compare an opaque field by text",
      actual: buildRow(["id", NUMBER], ["fn", callback]),
      expected: callbackRow,
      result: "equal",
    },
    {
      name: "read a nullable generic override in any field order",
      actual: buildRow(["data", buildUnion(record, NULL)], ["id", NUMBER]),
      expected: buildRow(["id", NUMBER], ["data", buildUnion(opaqueRecord, NULL)]),
      result: "equal",
    },
  ];

  it.each(cases)("should $name", checkComparison);

  it("should never switch spellings between replacements", checkReplacements);

  it("should compare deeply nested reordered unions in linear time", checkDeepUnion);

  it("should compare deeply nested nullable arrays in linear time", checkDeepArray);

  it("should compare deeply nested nullable rows in linear time", checkDeepRow);

  it("should isolate opaque spellings from other fields in a wide row", checkWideRow);

  function checkDeepUnion() {
    const buildNested = (...others: ComparableType[]) => {
      return Array.from({ length: 60 }).reduce<ComparableType>((inner) => {
        return buildUnion(buildRow(["next", inner]), ...others);
      }, NUMBER);
    };

    const result = new AnnotationComparer(OPTIONS).compare({
      actual: buildNested(NUMBER, STRING),
      expected: buildNested(STRING, NUMBER),
      hasAnnotation: true,
    });

    expect(result.kind).toBe("equal");
  }

  function checkDeepArray() {
    const buildNested = (leaf: ComparableType) => {
      return Array.from({ length: 60 }).reduce<ComparableType>((inner) => {
        return buildUnion(buildArray(inner), NULL);
      }, leaf);
    };

    const result = new AnnotationComparer(OPTIONS).compare({
      actual: buildNested(NUMBER),
      expected: buildNested(STRING),
      hasAnnotation: true,
    });

    expect(result.kind).toBe("different");
  }

  function checkDeepRow() {
    const buildNested = (leaf: ComparableType) => {
      return Array.from({ length: 60 }).reduce<ComparableType>((inner) => {
        return buildUnion(buildRow(["next", inner]), NULL);
      }, leaf);
    };

    const result = new AnnotationComparer(OPTIONS).compare({
      actual: buildNested(NUMBER),
      expected: buildNested(STRING),
      hasAnnotation: true,
    });

    expect(result.kind).toBe("different");
  }

  function checkWideRow() {
    const fields = Array.from({ length: 200 }, (_, index) => {
      const name = `field${index}`;
      const type = { kind: "type", value: `(x${index}: number) => void`, opaque: true } as const;
      return [name, type] as const;
    });

    const expected: ComparableType = {
      kind: "object",
      value: [
        ...fields,
        ["custom", { kind: "type", value: "Array", opaque: true }],
        ["ids", buildArray(NUMBER)],
      ],
    };

    const actual: ComparableType = {
      kind: "object",
      value: [
        ...fields.map(([name]) => [name, ANY] as const),
        ["custom", ANY],
        ["ids", buildType("Array<number>")],
      ],
    };

    const result = new AnnotationComparer(OPTIONS).compare({
      actual,
      expected,
      hasAnnotation: true,
    });

    expect(result.kind).toBe("equal");
  }

  function checkComparison({ actual, expected, options, result }: (typeof cases)[number]) {
    const comparison = new AnnotationComparer({ ...OPTIONS, ...options }).compare({
      actual,
      expected,
      hasAnnotation: true,
    });

    expect(comparison.kind).toBe(result);
  }

  function checkReplacements() {
    const transform = [
      ["; y", "; z"],
      [";z", ";w"],
    ] as const;

    const result = new AnnotationComparer({ ...OPTIONS, transform }).compare({
      actual: buildRow(["x", NUMBER], ["y", STRING]),
      expected: buildRow(["x", NUMBER], ["w", STRING]),
      hasAnnotation: true,
    });

    expect(result).toMatchObject({
      kind: "different",
      actualText: "{ x: number; z: string }",
      fixText: "{ x: number; z: string }",
    });
  }
});

function buildRow(...entries: [string, ComparableType, boolean?][]): ComparableType {
  return { kind: "object", value: entries };
}

function buildType(value: string): ComparableType {
  return { kind: "type", value };
}

function buildArray(value: ComparableType): ComparableType {
  return { kind: "array", value };
}

function buildUnion(...value: ComparableType[]): ComparableType {
  return { kind: "union", value };
}
