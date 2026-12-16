import { describe, expect, it } from "vitest";
import { aggregateRules, functionRules, operatorRules, windowRules } from "./rules";

describe("rules", () => {
  it("should give every function, aggregate, window and operator rule its own id", () => {
    // ARRANGE
    const rules = [...functionRules, ...aggregateRules, ...windowRules, ...operatorRules];

    // ACT
    const ids = new Set(rules.map((rule) => rule.id));

    // ASSERT
    expect(ids.size).toBe(rules.length);
  });
});
