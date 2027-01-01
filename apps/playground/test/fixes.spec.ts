import { describe, expect, it } from "vitest";
import { selectFixes } from "../src/fixes";

describe("selectFixes", () => {
  it("should take every fix, but only the first of two that change the same text", () => {
    // ARRANGE
    const first = { range: [0, 5], text: "a" } as const;
    const overlapping = { range: [3, 8], text: "b" } as const;
    const last = { range: [9, 9], text: "c" } as const;

    // ACT
    const fixes = selectFixes([{ fix: last }, { fix: first }, {}, { fix: overlapping }]);

    // ASSERT
    expect(fixes).toEqual([first, last]);
  });
});
