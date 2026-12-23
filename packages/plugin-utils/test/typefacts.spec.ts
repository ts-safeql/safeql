import * as parser from "@typescript-eslint/parser";
import { ESLintUtils, TSESLint, type TSESTree } from "@typescript-eslint/utils";
import dedent from "dedent";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PluginProjectFactsReader, PluginTypeFactsReader, typescript as TS } from "../src/index";

let rootDir: string;

beforeAll(() => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-plugin-typefacts-"));
});

afterAll(() => fs.rmSync(rootDir, { recursive: true, force: true }));

describe("PluginTypeFactsReader", () => {
  it("should read a node's type text, elements and property names", () => {
    // ARRANGE
    const { types, target } = readTarget({
      "main.ts": dedent`
        const row = { id: 1, tags: ["a"], pair: [1, "b"] as [number, string] };
        export const target = [row, row.id, row.tags, row.pair];
      `,
    });

    const [row, id, tags, pair] = listElements(target);

    // ACT
    const facts = {
      names: types.listPropertyNames(row),
      text: types.getTypeText(id),
      apparentText: types.getApparentTypeText(id),
      element: types.getArrayElementTypeText(tags),
      elementOfNumber: types.getArrayElementTypeText(id),
      pair: types.listTupleElementTypeTexts(pair),
    };

    // ASSERT
    expect(facts).toEqual({
      names: ["id", "tags", "pair"],
      text: "number",
      apparentText: "Number",
      element: "string",
      elementOfNumber: null,
      pair: ["number", "string"],
    });
  });

  it("should follow an imported name to its value and declaration in another file", () => {
    // ARRANGE
    const { types, target } = readTarget({
      "tables.ts": `const schema = "app"; export const table = [schema, "users"];`,
      "main.ts": `import { table } from "./tables.js"; export const target = table;`,
    });

    const identifier = assertIdentifier(target);

    // ACT
    const initializer = types.resolveInitializer(identifier);
    const value = initializer && types.getStaticValue(initializer);
    const declarations = types.listDeclarations(identifier);

    // ASSERT
    expect(value).toEqual(["app", "users"]);
    expect(declarations).toMatchObject([{ type: "VariableDeclarator" }]);
  });

  it("should read nothing from an imported file that does not parse", () => {
    // ARRANGE
    const { types, target } = readTarget({
      "broken.ts": "export const ok = 1; const a = ;",
      "main.ts": `import { ok } from "./broken.js"; export const target = ok;`,
    });

    const identifier = assertIdentifier(target);

    // ACT
    const found = [types.resolveInitializer(identifier), types.listDeclarations(identifier)];

    // ASSERT
    expect(found).toEqual([null, []]);
  });

  it("should match the name a package exports and not the name a local file gives it", () => {
    // ARRANGE
    const { types, target } = readTarget({
      "node_modules/pkg/index.d.ts": "export declare const other: unknown;",
      "barrel.ts": `export { other as f } from "pkg";`,
      "main.ts": `import { f } from "./barrel.js"; export const target = f;`,
    });

    const node = assertIdentifier(target);

    // ACT
    const matched = ["f", "other"].filter((exportName) => {
      return types.isImportedFrom({ node, moduleName: "pkg", exportName });
    });

    // ASSERT
    expect(matched).toEqual(["other"]);
  });

  it("should read a shorthand property's value as the variable it names", () => {
    // ARRANGE
    const { types, target } = readTarget({
      "node_modules/pkg/index.d.ts": "export declare const tag: unknown;",
      "main.ts": `import { tag } from "pkg"; const id = 1; export const target = { id, tag };`,
    });

    const [id, tag] = listShorthandValues(target);

    // ACT
    const facts = [
      types.getStaticValue(id),
      types.isImportedFrom({ node: tag, moduleName: "pkg" }),
    ];

    // ASSERT
    expect(facts).toEqual([1, true]);
  });

  it("should name a type that an ambient module declares", () => {
    // ARRANGE
    const { types, target } = readTarget({
      "virtual.d.ts": `declare module "virtual-pkg" { export interface Row { id: number } }`,
      "main.ts": dedent`
        /// <reference path="./virtual.d.ts" />
        import type { Row } from "virtual-pkg";
        export const target = { id: 1 } as Row;
      `,
    });

    // ACT
    const names = types.listTypeNamesFrom(target, "virtual-pkg");

    // ASSERT
    expect(new Set(names)).toEqual(new Set(["Row"]));
  });

  it("should name every base of an instance of a generic class", () => {
    // ARRANGE
    const { types, target } = readTarget({
      "main.ts": dedent`
        class Base {}
        class Middle<T> extends Base { value?: T }
        class Derived<T> extends Middle<T> {}
        export const target = new Derived<number>();
      `,
    });

    // ACT
    const names = types.listBaseTypeNames(target);

    // ASSERT
    expect(names).toEqual(["Middle", "Base"]);
  });
});

describe("PluginTypeFactsReader under ESLint", () => {
  it("should not call a function parameter reassignable", () => {
    // ARRANGE
    const code = dedent`
      export function listIds(ids: number[]) { return ids; }
      export const target = listIds;
    `;

    const { program, filePath } = readTarget({ "main.ts": code });
    const answers: boolean[] = [];

    const rule = ESLintUtils.RuleCreator.withoutDocs({
      create: (context) => ({
        "ReturnStatement > Identifier": (node: TSESTree.Identifier) => {
          const types = new PluginTypeFactsReader(ESLintUtils.getParserServices(context));
          answers.push(types.isReassignable(node));
        },
      }),
      meta: { type: "problem", schema: [], messages: {} },
      defaultOptions: [],
    });

    // ACT
    const messages = new TSESLint.Linter({ cwd: path.dirname(filePath) }).verify(
      code,
      {
        files: ["**/*.ts"],
        languageOptions: { parser, parserOptions: { programs: [program] } },
        plugins: { test: { rules: { rule } } },
        rules: { "test/rule": "error" },
      },
      { filename: filePath },
    );

    // ASSERT
    expect(messages).toEqual([]);
    expect(answers).toEqual([false]);
  });
});

describe("PluginProjectFactsReader", () => {
  it("should list the names that the project's own files import from a module", () => {
    // ARRANGE
    const { program } = readTarget({
      "node_modules/kysely/package.json": `{ "name": "kysely", "types": "index.d.ts" }`,
      "node_modules/kysely/index.d.ts": dedent`
        export declare class Kysely {}
        export declare class MysqlDialect {}
        export declare class PostgresDialect {}
        export declare class SqliteDialect {}
      `,
      "node_modules/pkg/package.json": `{ "name": "pkg", "types": "index.ts" }`,
      "node_modules/pkg/index.ts": `import { MysqlDialect } from "kysely"; export const other = MysqlDialect;`,
      "dialect.ts": dedent`
        import * as lib from "kysely";
        export type Other = lib.SqliteDialect;
        export const dialect = new lib.PostgresDialect();
      `,
      "main.ts": dedent`
        import { Kysely as Database, type SqliteDialect } from "kysely";
        import { other } from "pkg";
        import { dialect } from "./dialect.js";
        export const target = [Database, other, dialect];
      `,
    });

    const project = new PluginProjectFactsReader(program);

    // ACT
    const names = project.listImportedNames("kysely");

    // ASSERT
    expect(new Set(names)).toEqual(new Set(["PostgresDialect", "Kysely"]));
    expect(project.listImportedNames("pg")).toEqual([]);
  });
});

function readTarget(files: Record<string, string>) {
  const projectDir = fs.mkdtempSync(path.join(rootDir, "project-"));

  for (const [name, content] of Object.entries(files)) {
    const file = path.join(projectDir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  const filePath = path.join(projectDir, "main.ts");

  const program = TS.createProgram([filePath], {
    strict: true,
    module: TS.ModuleKind.NodeNext,
    moduleResolution: TS.ModuleResolutionKind.NodeNext,
    noEmit: true,
  });

  const code = files["main.ts"];
  const { ast, services } = parser.parseForESLint(code, {
    filePath,
    programs: [program],
    range: true,
  });
  const exported = ast.body.at(-1);

  if (services.program === null || exported?.type !== "ExportNamedDeclaration") {
    throw new Error("Expected type information and an exported target");
  }

  if (exported.declaration?.type !== "VariableDeclaration") {
    throw new Error("Expected the target to be a variable");
  }

  const [{ init }] = exported.declaration.declarations;

  if (init === null) {
    throw new Error("Expected the target to have a value");
  }

  return { program, filePath, types: new PluginTypeFactsReader(services), target: init };
}

function listElements(node: TSESTree.Expression): TSESTree.Node[] {
  return node.type === "ArrayExpression" ? node.elements.filter((element) => element !== null) : [];
}

function listShorthandValues(node: TSESTree.Expression): TSESTree.Identifier[] {
  const properties = node.type === "ObjectExpression" ? node.properties : [];

  return properties
    .map((property) => (property.type === "Property" ? property.value : property))
    .filter((value) => value.type === "Identifier");
}

function assertIdentifier(node: TSESTree.Expression): TSESTree.Identifier {
  if (node.type !== "Identifier") {
    throw new Error(`Expected an identifier, got ${node.type}`);
  }

  return node;
}
