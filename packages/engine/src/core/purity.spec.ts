import { builtinModules } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
});

describe("src/core", () => {
  it("should load src/core without any Node built-in", async () => {
    // ARRANGE
    const blocked = setNodeBuiltinsToThrow();

    // ACT
    const core = await import("./index");

    // ASSERT
    expect(blocked).toContain("node:fs");
    expect(core.functionRules.length).toBeGreaterThan(0);
  });
});

function setNodeBuiltinsToThrow() {
  const specifiers = builtinModules.flatMap((name) => {
    return name.startsWith("node:") ? [name] : [name, `node:${name}`];
  });

  for (const specifier of specifiers) {
    vi.doMock(specifier, () => {
      throw new Error(`src/core imported the Node built-in "${specifier}"`);
    });
  }

  return specifiers;
}
