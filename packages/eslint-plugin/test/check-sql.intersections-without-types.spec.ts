import { parseForESLint, type ParserOptions } from "@typescript-eslint/parser";
import { Linter, type Parser } from "@typescript-eslint/utils/ts-eslint";
import { describe, expect, inject, it } from "vitest";
import { rules } from "../src/index";

const parserWithoutServices: Parser.LooseParserModule = {
  parseForESLint(code, options) {
    return { ...parseForESLint(code, options as ParserOptions), services: {} };
  },
};

describe("an intersection of object types without type information", () => {
  it("should accept the same fields", () => {
    // ARRANGE
    const code = "sql<{ id: number } & { name: string }>`SELECT id, name FROM team`;";

    // ACT
    const messages = listMessages(code);

    // ASSERT
    expect(messages).toEqual([]);
  });

  it("should report a field of another type", () => {
    // ARRANGE
    const code = "sql<{ id: number } & { name: number }>`SELECT id, name FROM team`;";

    // ACT
    const messages = listMessages(code);

    // ASSERT
    expect(messages).toHaveLength(1);
  });
});

function listMessages(code: string) {
  const linter = new Linter({ configType: "flat" });
  const connections = { databaseUrl: inject("checkSqlDatabaseUrl"), targets: [{ tag: "sql" }] };

  return linter.verify(
    code,
    {
      files: ["**/*.ts"],
      plugins: { safeql: { rules } },
      languageOptions: { parser: parserWithoutServices },
      rules: { "safeql/check-sql": ["error", { connections }] },
    },
    "query.ts",
  );
}
