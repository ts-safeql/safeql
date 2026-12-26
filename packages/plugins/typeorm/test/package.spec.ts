import { execFileSync } from "node:child_process";
import path from "node:path";
import { describeEsmPackage, SUPPORTED_NODE_RANGE } from "@ts-safeql/test-utils/package-entries";
import dedent from "dedent";
import { describe, expect, it } from "vitest";

const PACKAGE_FOLDER = path.join(import.meta.dirname, "..");

describe("the published package", () => {
  it("should return the plugin as the default export from require() of the ESM build", () => {
    // ACT
    const shape = describeEsmPackage(PACKAGE_FOLDER);

    // ASSERT
    expect(shape).toEqual({
      main: "dist/index.mjs",
      types: "dist/index.d.mts",
      exports: { ".": { types: "./dist/index.d.mts", default: "./dist/index.mjs" } },
      engines: { node: SUPPORTED_NODE_RANGE },
      requiredKeys: { ".": ["__esModule", "default"] },
    });
  });

  it("should load without TypeScript, which a host such as oxlint doesn't have", () => {
    // ARRANGE
    const script = dedent`
      require(".");
      console.log(Object.keys(require.cache).filter((file) => /[\\/]typescript[\\/]/.test(file)).length);
    `;

    // ACT
    const output = execFileSync(process.execPath, ["-e", script], { cwd: PACKAGE_FOLDER });

    // ASSERT
    expect(output.toString().trim()).toBe("0");
  });
});
