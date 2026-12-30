import { parseForESLint } from "@typescript-eslint/parser";
import type { TSESTree } from "@typescript-eslint/utils";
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

  it("should list the property names of every member of a union", () => {
    // ARRANGE
    const { types, target } = readTarget({
      "main.ts": dedent`
        type Filter = { sql: string; values: string[] } | { sql: string; name: string } | null;
        declare const filter: Filter;
        export const target = filter;
      `,
    });

    // ACT
    const names = types.listPropertyNames(target);

    // ASSERT
    expect(names).toEqual(["sql", "values", "name"]);
  });

  it("should describe a row by the keys it has when the code runs", () => {
    // ARRANGE
    const { types, target } = readTarget({
      "main.ts": dedent`
        declare const brand: unique symbol;
        class Member {
          #cache = 1;
          readonly [brand] = "Member";
          id = this.#cache;
          name?: string;
          save() {}
          get label() { return this.name; }
        }
        declare const member: Member;
        declare const members: readonly Member[];
        declare const withoutId: Omit<Member, "id">;
        declare const either: { id: number } | { onSave: () => void };
        export const target = [member, members, withoutId, either];
      `,
    });

    // ACT
    const rows = listElements(target).map((node) => types.describeRow(node));

    // ASSERT
    expect(rows).toEqual([
      { isList: false, keys: ["id", "name"], canBeText: false },
      { isList: true, keys: ["id", "name"], canBeText: false },
      { isList: false, keys: ["name"], canBeText: false },
      { isList: false, keys: ["id", "onSave"], canBeText: false },
    ]);
  });

  it("should describe plain values as rows without keys", () => {
    // ARRANGE
    const { types, target } = readTarget({
      "main.ts": dedent`
        type MemberId = number & { readonly brand: "MemberId" };
        declare const ids: (MemberId | null)[];
        declare const pair: [bigint, Date];
        declare const column: "id" | "name";
        export const target = [ids, pair, column];
      `,
    });

    // ACT
    const rows = listElements(target).map((node) => types.describeRow(node));

    // ASSERT
    expect(rows).toEqual([
      { isList: true, keys: [], canBeText: false },
      { isList: true, keys: [], canBeText: false },
      { isList: false, keys: [], canBeText: true },
    ]);
  });

  it("should not describe a row whose type does not name every key", () => {
    // ARRANGE
    const { types, target } = readTarget({
      "main.ts": dedent`
        declare const record: Record<string, string>;
        declare const partlyKnown: { id: number } & Record<string, string>;
        declare const unknownRow: any;
        export const target = [record, partlyKnown, unknownRow];
      `,
    });

    // ACT
    const rows = listElements(target).map((node) => types.describeRow(node));

    // ASSERT
    expect(rows).toEqual([null, null, null]);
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

  it("should find the expression of a TypeScript node, and nothing for another kind of node", () => {
    // ARRANGE
    const { types, target } = readTarget({
      "main.ts": `export const target = [1, ...[2], (id: number) => id];`,
    });
    const [value, spread, callback] = listElements(target).map((node) => types.getTsNode(node));
    const parameters = TS.isArrowFunction(callback) ? callback.parameters : [];

    // ACT
    const found = [value, spread, ...parameters].map((node) => types.findExpression(node));

    // ASSERT
    expect(found).toEqual([expect.objectContaining({ type: "Literal" }), null, null]);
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
  const { ast, services } = parseForESLint(code, { filePath, programs: [program], range: true });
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

  return { program, types: new PluginTypeFactsReader(services), target: init };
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
