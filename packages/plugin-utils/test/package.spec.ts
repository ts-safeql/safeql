import fs from "node:fs";
import path from "node:path";
import { describeEsmPackage, SUPPORTED_NODE_RANGE } from "@ts-safeql/test-utils/package-entries";
import { describe, expect, it } from "vitest";

describe("the published package", () => {
  it("should return the plugin-utils exports from require() of the ESM-only build", () => {
    // ARRANGE
    const packageDir = path.join(import.meta.dirname, "..");

    // ACT
    const shape = describeEsmPackage(packageDir);

    // ASSERT
    expect(shape).toEqual({
      main: "dist/index.mjs",
      types: "dist/index.d.mts",
      exports: {
        ".": { types: "./dist/index.d.mts", default: "./dist/index.mjs" },
        "./testing": {
          types: "./dist/plugin-test-driver.d.mts",
          default: "./dist/plugin-test-driver.mjs",
        },
      },
      engines: { node: SUPPORTED_NODE_RANGE },
      requiredKeys: {
        ".": [
          "NODE_POSTGRES_TYPES",
          "PluginContextBuilder",
          "PluginManager",
          "PluginProjectFactsReader",
          "PluginTypeFactsReader",
          "ast",
          "definePlugin",
          "isAssignableTo",
          "matchesQueryNodeSelector",
          "quoteIdentifier",
          "quoteIdentifierPath",
          "quoteLiteral",
          "typescript",
        ],
        "./testing": ["PluginTestDriver"],
      },
    });
  });

  it("should ship files whose names have no hash, so that a patch of one also fits the next release", () => {
    // ARRANGE
    const distDir = path.join(import.meta.dirname, "..", "dist");

    // ACT
    const files = fs.readdirSync(distDir, { recursive: true, encoding: "utf8" });

    // ASSERT
    expect(files.filter((file) => /\.[\w-]{8}\.(mjs|d\.m?ts)$/.test(file))).toEqual([]);
  });
});
