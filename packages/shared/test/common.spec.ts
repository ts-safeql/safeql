import assert from "assert";
import { describe, it } from "vitest";
import { deepMergeDefaults } from "../src/index";

describe("deepMergeDefaults", () => {
  it("should never overwrite values already present in the target", () => {
    // ARRANGE
    const target = { a: 1 };

    // ACT
    const merged = deepMergeDefaults(target, { a: 2, b: 3 });

    // ASSERT
    assert.deepEqual(merged, { a: 1, b: 3 });
  });

  it("should fill undefined target values from the defaults", () => {
    // ARRANGE
    const target = { a: undefined };

    // ACT
    const merged = deepMergeDefaults(target, { a: 2 });

    // ASSERT
    assert.deepEqual(merged, { a: 2 });
  });

  it("should merge nested plain objects recursively", () => {
    // ARRANGE
    const target = { a: { x: 1 } };

    // ACT
    const merged = deepMergeDefaults(target, { a: { x: 2, y: 3 } });

    // ASSERT
    assert.deepEqual(merged, { a: { x: 1, y: 3 } });
  });

  it("should not merge arrays", () => {
    // ARRANGE
    const target = { a: [1] };

    // ACT
    const merged = deepMergeDefaults(target, { a: [2, 3] });

    // ASSERT
    assert.deepEqual(merged, { a: [1] });
  });
});
