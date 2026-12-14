import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, describe, expect, it } from "vitest";
import { findNearestPackageJsonDir } from "./node.utils";

describe("findNearestPackageJsonDir", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-pkg-"));

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it("should find the closest ancestor with a package.json so config is per package", () => {
    // ARRANGE
    const pkg = path.join(root, "pkg");
    fs.mkdirSync(path.join(pkg, "src", "deep"), { recursive: true });
    fs.writeFileSync(path.join(pkg, "package.json"), "{}");

    // ACT
    const found = findNearestPackageJsonDir(path.join(pkg, "src", "deep", "file.ts"));

    // ASSERT
    expect(found).toBe(pkg);
  });

  it("should fall back to the file's directory when no package.json exists", () => {
    // ARRANGE
    const loose = path.resolve("/safeql-no-such-directory", "src");

    // ACT
    const found = findNearestPackageJsonDir(path.join(loose, "file.ts"));

    // ASSERT
    expect(found).toBe(loose);
  });
});
