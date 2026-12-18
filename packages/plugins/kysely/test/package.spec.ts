import path from "node:path";
import { describeEsmPackage, SUPPORTED_NODE_RANGE } from "@ts-safeql/test-utils/package-entries";
import { describe, expect, it } from "vitest";

describe("the published package", () => {
  it("should return the plugin as the default export from require() of the ESM build", () => {
    // ARRANGE
    const packageDir = path.join(import.meta.dirname, "..");

    // ACT
    const shape = describeEsmPackage(packageDir);

    // ASSERT
    expect(shape).toEqual({
      main: "dist/index.mjs",
      types: "dist/index.d.mts",
      exports: { ".": { types: "./dist/index.d.mts", default: "./dist/index.mjs" } },
      engines: { node: SUPPORTED_NODE_RANGE },
      requiredKeys: { ".": ["__esModule", "default"] },
    });
  });
});
