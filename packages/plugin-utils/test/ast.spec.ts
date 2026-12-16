import dedent from "dedent";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import type * as ts from "typescript";
import { afterAll, beforeAll, describe, it } from "vitest";
import { ast, typescript as TS } from "../src/index";

let rootDir: string;

beforeAll(() => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-plugin-ast-"));
});

afterAll(() => fs.rmSync(rootDir, { recursive: true, force: true }));

describe("getStaticValue", () => {
  it("should resolve cyclic initializers to UNRESOLVED instead of recursing forever", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": dedent`
        // @ts-nocheck
        const a = b; const b = a; export const target = a;
      `,
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, ast.UNRESOLVED);
  });

  it("should resolve the same symbol independently in sibling positions", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": "const value = 1; export const target = [value, value];",
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.deepEqual(value, [1, 1]);
  });

  it("should leave a destructuring default unresolved when the source is unknown", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": `declare function make(): { a?: number }; const { a = 5 } = make(); export const target = a;`,
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, ast.UNRESOLVED);
  });

  it("should leave a parameter destructuring default unresolved", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": `export function f({ b = 7 }: { b?: number }) { const target = b; return target; }`,
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, ast.UNRESOLVED);
  });

  it("should leave a default unresolved when a spread may provide the key", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": `declare const other: { a?: number }; const { a = 5 } = { ...other }; export const target = a;`,
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, ast.UNRESOLVED);
  });

  it("should apply a default when the object literal source lacks the key", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": dedent`
        // @ts-nocheck
        const { a = 5 } = { b: 1 }; export const target = a;
      `,
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, 5);
  });

  it("should apply a default when the array literal source lacks the element", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": dedent`
        // @ts-nocheck
        const [first, second = 5] = [1]; export const target = second;
      `,
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, 5);
  });

  it("should apply a default when a type assertion wraps an object literal source", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": "const { a = 5 } = {} as { a?: number }; export const target = a;",
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, 5);
  });

  it("should apply a default when a type assertion wraps an array literal source", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": "const [first = 5] = [] as number[]; export const target = first;",
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, 5);
  });

  it("should leave a default unresolved when an accessor provides the key", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": "const { a = 5 } = { get a() { return 3; } }; export const target = a;",
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, ast.UNRESOLVED);
  });

  it("should leave a default unresolved when an array spread may provide the element", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": `declare const rest: number[]; const [first, second = 5] = [...rest]; export const target = second;`,
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, ast.UNRESOLVED);
  });

  it("should apply a default when the array literal source has a hole at the element", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": "const [first = 5] = [, 1]; export const target = first;",
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, 5);
  });

  it("should resolve a destructured binding to the bound value over its default", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": "const { a = 5 } = { a: 3 }; export const target = a;",
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, 3);
  });

  it.each([
    {
      title: "read the variable behind a shorthand property",
      code: "const value = 3; const { value: a = 5 } = { value };",
      expected: 3,
    },
    {
      title: "leave a variable that can be reassigned unresolved",
      code: "let a = 1; a = 2;",
      expected: ast.UNRESOLVED,
    },
    {
      title: "read a bound object property through a type assertion",
      code: "const { a = 5 } = { a: 3 } as { a?: number };",
      expected: 3,
    },
    {
      title: "read a bound array element through a type assertion",
      code: "const [a = 5] = [3] as [number?];",
      expected: 3,
    },
    {
      title: "leave a default unresolved when every object inherits the key",
      code: "const { toString: a = 5 } = {};",
      expected: ast.UNRESOLVED,
    },
    {
      title: "leave a property unresolved when a later spread may replace it",
      code: "const other: { a?: number } = { a: 9 }; const { a = 5 } = { a: 3, ...other };",
      expected: ast.UNRESOLVED,
    },
    {
      title: "read a property written after a spread",
      code: "const other: { a?: number } = { a: 9 }; const { a = 5 } = { ...other, a: 3 };",
      expected: 3,
    },
    {
      title: "leave an element unresolved when a spread comes before it",
      code: "const xs = [1, 2] as const; const [, a = 5] = [...xs, 9];",
      expected: ast.UNRESOLVED,
    },
  ])("should $title", ({ code, expected }) => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "main.ts": `// @ts-nocheck\n${code} export const target = a;`,
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert.equal(value, expected);
  });

  it("should stop at a value that repeats into too many elements", () => {
    // ARRANGE
    const doublings = Array.from({ length: 14 }, (_, i) => `const c${i + 1} = [c${i}, c${i}];`);

    const { symbols, sourceFile } = createProject({
      "main.ts": `const c0 = 1; ${doublings.join(" ")} export const target = c14;`,
    });

    // ACT
    const value = symbols.getStaticValue(getInitializerOf(sourceFile, "target"));

    // ASSERT
    assert(value === ast.UNRESOLVED);
  });
});

describe("isImportedFrom", () => {
  it("should match a symbol re-exported through a local module from its package", () => {
    // ARRANGE
    const { symbols, sourceFile } = createProject({
      "node_modules/some-lib/package.json": JSON.stringify({
        name: "some-lib",
        types: "index.d.ts",
      }),
      "node_modules/some-lib/index.d.ts": "export declare const tag: unknown;",
      "reexport.ts": 'export { tag } from "some-lib";',
      "main.ts": 'import { tag } from "./reexport.js"; export const target = tag;',
    });

    // ACT
    const imported = symbols.isImportedFrom(getInitializerOf(sourceFile, "target"), "some-lib");

    // ASSERT
    assert(imported);
  });

  it("should not match a package that only contains the declaring one", () => {
    // ARRANGE
    const inner = "node_modules/outer/node_modules/inner";

    const { symbols, sourceFile } = createProject({
      [`${inner}/index.d.ts`]: "export declare const tag: unknown;",
      "main.ts": `import { tag } from "./${inner}/index.js"; export const target = tag;`,
    });

    const target = getInitializerOf(sourceFile, "target");

    // ACT
    const owners = ["outer", "inner"].filter((name) => symbols.isImportedFrom(target, name));

    // ASSERT
    assert.deepEqual(owners, ["inner"]);
  });
});

function createProject(files: Record<string, string>) {
  const projectDir = fs.mkdtempSync(path.join(rootDir, "project-"));

  for (const [fileName, content] of Object.entries(files)) {
    const filePath = path.join(projectDir, fileName);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }

  const mainPath = path.join(projectDir, "main.ts");

  const program = TS.createProgram([mainPath], {
    strict: true,
    module: TS.ModuleKind.NodeNext,
    moduleResolution: TS.ModuleResolutionKind.NodeNext,
    noEmit: true,
  });

  const sourceFile = program.getSourceFile(mainPath);
  assert(sourceFile);

  return { symbols: new ast.TypeScriptSymbolResolver(program.getTypeChecker()), sourceFile };
}

function getInitializerOf(sourceFile: ts.SourceFile, variableName: string): ts.Expression {
  const initializer = findVariableInitializer(sourceFile, variableName);

  if (!initializer) {
    throw new Error(`variable ${variableName} not found`);
  }

  return initializer;
}

function findVariableInitializer(node: ts.Node, variableName: string): ts.Expression | undefined {
  if (
    TS.isVariableDeclaration(node) &&
    TS.isIdentifier(node.name) &&
    node.name.text === variableName
  ) {
    return node.initializer;
  }

  return TS.forEachChild(node, (child) => findVariableInitializer(child, variableName));
}
