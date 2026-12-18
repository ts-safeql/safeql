import { defineConfig } from "eslint/config";
import { describe, expect, it } from "vitest";
import safeql from "../src/config";

describe("config helpers", () => {
  it("should fit inside ESLint's defineConfig", () => {
    // ACT
    const configs = defineConfig(
      safeql.configs.useConfigFile,
      safeql.configs.connections({
        databaseUrl: "postgres://localhost/db",
        targets: [{ tag: "sql" }],
      }),
    );

    const rules = configs.map((config) => config.rules?.["@ts-safeql/check-sql"]);

    // ASSERT
    expect(rules).toEqual([
      ["error", { useConfigFile: true }],
      [
        "error",
        { connections: { databaseUrl: "postgres://localhost/db", targets: [{ tag: "sql" }] } },
      ],
    ]);
  });
});
