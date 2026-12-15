import { describe, expect, it } from "vitest";
import { AnnotationComparer, type ComparableType, type CompareOptions } from "../src/index";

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
});

function buildRow(...entries: [string, ComparableType, boolean?][]): ComparableType {
  return { kind: "object", value: entries };
}
