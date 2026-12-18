import { Linter, type FlatConfig } from "@typescript-eslint/utils/ts-eslint";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { rules } from "../src/index";

describe("plugin connection defaults", () => {
  it("should name a plugin target that has neither a tag nor a wrapper", () => {
    // ARRANGE
    const linter = new Linter({ configType: "flat" });
    const plugin = path.resolve(__dirname, "../src/rules/ts-fixture/targetless-plugin.ts");

    const connections = {
      databaseUrl: inject("checkSqlDatabaseUrl"),
      plugins: [{ package: plugin, config: {} }],
    };

    const config: FlatConfig.Config = {
      files: ["**/*.ts"],
      plugins: { safeql: { rules } },
      rules: { "safeql/check-sql": ["error", { connections }] },
    };

    // ACT
    const checkFile = () => linter.verify("sql`SELECT 1`;", config, "query.ts");

    // ASSERT
    expect(checkFile).toThrow('A target needs a "tag" or a "wrapper"');
  });
});
