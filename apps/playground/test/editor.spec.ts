import { describe, expect, it } from "vitest";
import { PlaygroundChecker } from "../src/checker/checker";
import { findRange } from "../src/editor";

describe("findRange", () => {
  it.each([
    ["a TypeScript syntax error", "const a = 1;\nconst b = ];", "];"],
    ["a wrong ESLint comment", "\n/* eslint-env browser */", "/* eslint-env browser */"],
    ["a problem after a line separator", "// a\u2028b\nsql`SELECT nope`;", "nope`;"],
    ["a problem in a query", "\nsql`SELECT nope`;", "nope`;"],
  ])("should find the place of %s", async (_, code, expected) => {
    // ARRANGE
    const result = await new PlaygroundChecker().check({ schema: "", code });
    const [problem] = result.kind === "checked" ? result.messages : [];

    // ACT
    const { from } = findRange(code, problem);

    // ASSERT
    expect(code.slice(from)).toBe(expected);
  });
});
