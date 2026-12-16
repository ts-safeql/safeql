import type { ComparableType } from "@ts-safeql/engine";
import { parseForESLint } from "@typescript-eslint/parser";
import { TSESLint } from "@typescript-eslint/utils";
import dedent from "dedent";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { AnnotationResolver } from "./annotation-ts";
import { TsTypeFactsResolver } from "./typefacts-ts";

const NUMBER: ComparableType = { kind: "type", value: "number" };

describe("AnnotationResolver", () => {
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
});

type ParserOnlyScenario = { annotation: string; fields: unknown[] | null };
type GenericScenario = { generic: string; keepsUndefined: boolean };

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
