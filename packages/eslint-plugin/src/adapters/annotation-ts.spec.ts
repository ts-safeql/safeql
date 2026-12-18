import { AnnotationComparer, type ComparableType } from "@ts-safeql/engine";
import { parseForESLint } from "@typescript-eslint/parser";
import { TSESLint } from "@typescript-eslint/utils";
import dedent from "dedent";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { AnnotationResolver } from "./annotation-ts";
import { TsTypeFactsResolver } from "./typefacts-ts";

const NUMBER: ComparableType = { kind: "type", value: "number" };
const STRING: ComparableType = { kind: "type", value: "string" };
const options = { nullAsOptional: false, nullAsUndefined: false, inferLiterals: true };

describe("AnnotationResolver", () => {
  it("should preserve primitive names and optional properties through aliases", checkPrimitives);

  it(
    "should merge disjoint fields and identical shared fields regardless of syntax",
    checkIntersection,
  );

  it.each([
    ["{ x: string }", "{ x: never }"],
    ["{ x?: number }", "{ x: number }"],
    ["{ x: any }", "{ x: any }"],
    ["({ x: number } | { y: string })", "{ x: number } | { x: number;y: string }"],
    ["{ [key: string]: number }", "{ x: number } & { [key: string]: number }"],
    ["{ (): void }", "{ x: number } & { (): void }"],
    ["{ new (): object }", "{ x: number } & { new (): object }"],
    ["{ method(): string }", "{ method: () => string;x: number }"],
    ["number[]", "{ x: number } & number[]"],
    ["{ [K in 'x']: number }", "{ x: number }"],
    ["(true extends false ? never : { x: number })", "{ x: number }"],
    ["Partial<{ x: number }>", "{ x: number }"],
  ])("should read { x: number } & %s as %s", checkOperand);

  it("should preserve grouping in an array of a reserved union", checkGrouping);

  it("should retain an unsupported annotation verbatim without type information", checkOpaque);

  it("should resolve each level of a shared graph once", checkSharedTypes);

  it("should expand distinct instantiations and stop on unbounded recursion", checkExpansion);

  it.each([
    { annotation: "{ x: number } & { x: number }", fields: [["x", NUMBER, false]] },
    { annotation: "{ x: number } & { x: string }", fields: null },
    { annotation: "{ x: Ref } & string", fields: null },
  ])("should read $annotation without type information", checkWithoutTypes);

  it.each([
    { generic: "type Opt<T> = { x?: T }", keepsUndefined: true },
    { generic: "interface Opt<T> { x?: T | null }", keepsUndefined: true },
    { generic: "type Opt<T> = In<T | null>; type In<U> = { x?: U }", keepsUndefined: true },
    { generic: "type Opt<T> = { x?: T extends undefined ? never : T }", keepsUndefined: false },
  ])("should keep an optional field's undefined only when passed to $generic", checkTypeArgument);

  function checkWithoutTypes({ annotation, fields }: ParserOnlyScenario) {
    const type = resolveWithoutTypes(`type Row = ${annotation};`);

    expect(type).toMatchObject(
      fields === null
        ? { kind: "type", value: annotation, type: annotation, opaque: true }
        : { kind: "object", value: fields },
    );
  }

  function checkTypeArgument({ generic, keepsUndefined }: GenericScenario) {
    const [plain, passed] = resolveTypes(dedent`
      ${generic};
      type Plain = Opt<string>;
      type Passed = Opt<string | undefined>;
    `).map((type) => JSON.stringify(type).includes('"undefined"'));

    expect({ plain, passed }).toEqual({ plain: false, passed: keepsUndefined });
  }

  function checkSharedTypes() {
    const levels = Array.from({ length: 18 }, (_, i) => {
      return `type L${i + 1} = { a: L${i}; b: L${i} };`;
    });

    const code = ["type L0 = { id: number };", ...levels, "type Row = L18;"].join("\n");
    let type = resolveTypes(code).at(-1);

    for (let i = 0; i < levels.length; i++) {
      if (type?.kind !== "object") {
        throw new Error("Missing level");
      }

      const [[, left], [, right]] = type.value;
      expect(left).toBe(right);
      type = left;
    }

    expect(type).toMatchObject({ kind: "object", value: [["id", NUMBER, false]] });
  }

  function checkExpansion() {
    const code = "type Grow<T> = { next: Grow<T[]> }; type Row = Grow<number>;";
    const row = resolveTypes(code).at(-1);

    expect(row).toMatchObject({
      kind: "object",
      value: [["next", { kind: "object", value: [["next", { kind: "object" }, false]] }, false]],
    });
  }

  function checkPrimitives() {
    const names = [
      "bigint",
      "symbol",
      "boolean",
      "object",
      "never",
      "unknown",
      "undefined",
      "void",
    ];

    const fields = names.map((name) => `${name}?: ${name}`).join("; ");

    const actual: ComparableType = {
      kind: "object",
      value: names.map((name) => [name, { kind: "type", value: name }, true]),
    };

    const results = compareBoth({ annotation: `{ ${fields} }`, actual });

    expect(results).toEqual(["equal", "equal"]);
  }

  function checkIntersection() {
    const annotation = dedent`
      { x?: Array<number | string>; y: number } &
      { x?: (string | number)[]; z: number }
    `;

    const actual: ComparableType = {
      kind: "object",
      value: [
        ["x", { kind: "array", value: { kind: "union", value: [NUMBER, STRING] } }, true],
        ["y", NUMBER],
        ["z", NUMBER],
      ],
    };

    const results = compareBoth({ annotation, actual });

    expect(results).toEqual(["equal", "equal"]);
  }

  function checkOperand(operand: string, text: string) {
    const code = dedent`
      type Row = { x: number } & ${operand};
      type Alias = Row;
    `;

    const comparer = new AnnotationComparer(options);
    const texts = resolveTypes(code).map((type) => comparer.toComparableText(type));

    expect(texts).toEqual([text, text]);
  }

  function checkGrouping() {
    const actual: ComparableType = { kind: "type", value: "number | string[]" };

    const results = compareBoth({
      annotation: "Array<number | string>",
      actual,
      reserved: ["number | string"],
    });

    expect(results).toEqual(["different", "different"]);
  }

  function checkOpaque() {
    const expected = resolveWithoutTypes("type Row = { x: number; [key: string]: number };");

    const comparison = new AnnotationComparer(options).compare({
      actual: { kind: "object", value: [["x", NUMBER]] },
      expected,
      hasAnnotation: true,
    });

    expect(comparison).toMatchObject({
      kind: "different",
      expectedText: "{ x: number; [key: string]: number }",
    });
  }
});

type ParserOnlyScenario = { annotation: string; fields: unknown[] | null };
type GenericScenario = { generic: string; keepsUndefined: boolean };
type Scenario = { annotation: string; actual: ComparableType; reserved?: string[] };

function compareBoth({ annotation, actual, reserved }: Scenario) {
  const code = dedent`
    type Row = ${annotation};
    type Alias = Row;
  `;

  return resolveTypes(code, reserved).map((expected) => {
    const result = new AnnotationComparer(options).compare({
      actual,
      expected,
      hasAnnotation: true,
    });

    return result.kind;
  });
}

function resolveWithoutTypes(code: string) {
  const { ast } = parseForESLint(code);
  const sourceCode = new TSESLint.SourceCode(code, ast);
  const resolver = new AnnotationResolver({ sourceCode, facts: null, reserved: new Set() });
  const [alias] = ast.body;

  if (alias.type !== "TSTypeAliasDeclaration") {
    throw new Error("Expected a type alias");
  }

  return resolver.resolve(alias.typeAnnotation);
}

function resolveTypes(code: string, reserved?: string[]) {
  const filePath = resolve("row.ts");
  const settings = { strict: true, lib: ["lib.es5.d.ts"], types: [] };
  const host = ts.createCompilerHost(settings);

  const getSourceFile = host.getSourceFile;

  host.getSourceFile = (file, ...args) => {
    return file === filePath
      ? ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
      : getSourceFile(file, ...args);
  };

  const program = ts.createProgram([filePath], settings, host);
  const { ast, services } = parseForESLint(code, { filePath, programs: [program] });

  if (!services.program) {
    throw new Error("Expected type information");
  }

  const sourceCode = new TSESLint.SourceCode(code, ast);
  const facts = new TsTypeFactsResolver({ services, overrides: {} });
  const resolver = new AnnotationResolver({ sourceCode, facts, reserved: new Set(reserved) });

  return ast.body.slice(-2).map((alias) => {
    if (alias.type !== "TSTypeAliasDeclaration") {
      throw new Error("Expected a type alias");
    }

    return resolver.resolve(alias.typeAnnotation);
  });
}
