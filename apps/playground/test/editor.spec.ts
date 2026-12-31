import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { PlaygroundChecker } from "../src/checker/checker";
import { findRange } from "../src/editor";

describe("findRange", () => {
  it.each([
    ["a TypeScript syntax error", "const a = 1;\nconst b = ];", "];"],
    ["a problem in a query", "\nsql`SELECT nope`;", "nope`;"],
  ])("should find the place of %s", async (_, code, expected) => {
    // ARRANGE
    const result = await new PlaygroundChecker().check({ schema: "", code });
    const [problem] = result.kind === "checked" ? result.messages : [];

    // ACT
    const { from } = findRange(Text.of(code.split("\n")), problem);

    // ASSERT
    expect(code.slice(from)).toBe(expected);
  });
});
