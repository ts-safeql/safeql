import { Linter, type FlatConfig } from "@typescript-eslint/utils/ts-eslint";
import { createRequire } from "node:module";
import { describe, expect, inject, it } from "vitest";
import { rules } from "../src/index";

describe("a linter that gives no type information", () => {
  it("should check queries without loading typescript", () => {
    // ARRANGE
    const linter = new Linter({ configType: "flat" });
    const connections = { databaseUrl: inject("checkSqlDatabaseUrl"), targets: [{ tag: "sql" }] };

    const config: FlatConfig.Config = {
      files: ["**/*.ts"],
      plugins: { safeql: { rules } },
      rules: { "safeql/check-sql": ["error", { connections }] },
    };

    // ACT
    const messages = linter.verify("sql`SELECT idx FROM member`;", config, "query.ts");
    const reported = messages.map((message) => message.message);
    const loaded = listLoadedTypeScriptFiles();

    // ASSERT
    expect(reported).toEqual([
      'Invalid Query: column "idx" does not exist\nHint: Perhaps you meant to reference the column "member.id".',
    ]);

    expect(loaded).toEqual([]);
  });
});

function listLoadedTypeScriptFiles() {
  const { cache } = createRequire(import.meta.url);
  return Object.keys(cache).filter((file) => file.includes("/node_modules/typescript/"));
}
