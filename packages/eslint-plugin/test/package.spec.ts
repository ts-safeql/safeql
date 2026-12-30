import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describeEsmPackage, SUPPORTED_NODE_RANGE } from "@ts-safeql/test-utils/package-entries";
import { describe, expect, it } from "vitest";

interface Manifest {
  dependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional: boolean }>;
  engines?: { node: string };
}

describe("the published package", () => {
  it("should return the config itself, not a module, when requiring the config entry", () => {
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
        "./config": { types: "./dist/config.d.mts", default: "./dist/config.mjs" },
      },
      engines: { node: SUPPORTED_NODE_RANGE },
      requiredKeys: { ".": ["defineConfig", "rules"], "./config": ["configs"] },
    });
  });

  it("should depend only on packages that run on the oldest supported Node.js", () => {
    // ARRANGE
    const packageDir = path.join(import.meta.dirname, "..");
    const { dependencies } = readManifest(packageDir);
    const oldestNode = findOldestNode(SUPPORTED_NODE_RANGE);

    // ACT
    const tooNew = Object.keys(dependencies).filter((name) => {
      const { engines } = readManifest(path.join(packageDir, "node_modules", name));
      const needed = findOldestNode(engines?.node ?? ">=0");
      return needed.localeCompare(oldestNode, undefined, { numeric: true }) > 0;
    });

    // ASSERT
    expect(tooNew).toEqual([]);
  });

  it("should require the packages its type declarations import", () => {
    // ARRANGE
    const packageDir = path.join(import.meta.dirname, "..");

    // ACT
    const { peerDependencies, peerDependenciesMeta = {} } = readManifest(packageDir);
    const required = Object.keys(peerDependencies).filter((name) => !peerDependenciesMeta[name]);

    // ASSERT
    expect(required).toEqual(["@typescript-eslint/utils", "eslint"]);
  });

  it("should ship PostgreSQL's license with the parser derived from it", () => {
    // ARRANGE
    const packageDir = path.join(import.meta.dirname, "..");

    // ACT
    const packed = execFileSync("pnpm", ["pack", "--dry-run", "--json"], { cwd: packageDir });

    // ASSERT
    expect(packed.toString()).toContain("LICENSE-POSTGRESQL");
  });

  it("should publish config types that TypeScript 5.0 can parse", () => {
    // ARRANGE
    const declarations = path.join(import.meta.dirname, "..", "dist", "config.d.mts");

    // ACT
    const exported = fs.readFileSync(declarations, "utf8").match(/^export .*$/gm);

    // ASSERT
    expect(exported).toEqual(["export { config as default };"]);
  });

  it("should keep the names of its shared files, so that a patch of one also fits the next release", () => {
    // ARRANGE
    const sharedDir = path.join(import.meta.dirname, "..", "dist", "shared");

    // ACT
    const files = fs.readdirSync(sharedDir).filter((file) => !file.endsWith(".map"));

    // ASSERT
    expect(files.sort()).toEqual(["engine.mjs", "rules.mjs", "types.d.mts", "types.d.ts"]);
  });
});

function readManifest(packageDir: string): Manifest {
  return JSON.parse(fs.readFileSync(path.join(packageDir, "package.json"), "utf8"));
}

function findOldestNode(range: string): string {
  return range.replace(/^>= ?/, "");
}
