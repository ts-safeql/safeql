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
});

function buildRow(...entries: [string, ComparableType, boolean?][]): ComparableType {
  return { kind: "object", value: entries };
}
