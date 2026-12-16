import { describe, expect, it } from "vitest";
import { type Measured, type Baseline, checkBaseline, updateBaseline } from "./baseline.ts";

const BASELINE: Baseline = {
  neverNull: { pg17: 4 },
  uncaughtDropNull: { pg17: 3 },
  uncaughtWidenToString: { pg17: 2 },
  uncaughtDropArray: { pg17: 1 },
  builtinMismatches: { pg17: 0 },
  sourceMismatches: { pg17: 10 },
  outerJoinMismatches: { pg17: 0 },
};

describe("checkBaseline", () => {
  it("should reject a number that went above the baseline", () => {
    // ARRANGE
    const measured = buildMeasured(11);

    // ACT
    const check = checkBaseline(BASELINE, measured);

    // ASSERT
    expect(check.problems).toEqual([
      "pg17.sourceMismatches went up from 10 to 11, above the baseline (lower it in the code, or raise it in baseline.json with a reason in the PR)",
    ]);
  });

  it("should reject a never-null count that went above the baseline", () => {
    // ARRANGE
    const base = buildMeasured(10);
    const measured = { ...base, counts: { ...base.counts, neverNull: 5 } };

    // ACT
    const check = checkBaseline(BASELINE, measured);

    // ASSERT
    expect(check.problems).toEqual([
      "pg17.neverNull went up from 4 to 5, above the baseline (lower it in the code, or raise it in baseline.json with a reason in the PR)",
    ]);
  });

  it("should reject an uncaught mutant count that went above the baseline", () => {
    // ARRANGE
    const base = buildMeasured(10);
    const measured = { ...base, counts: { ...base.counts, uncaughtDropNull: 4 } };

    // ACT
    const check = checkBaseline(BASELINE, measured);

    // ASSERT
    expect(check.problems).toEqual([
      "pg17.uncaughtDropNull went up from 3 to 4, above the baseline (lower it in the code, or raise it in baseline.json with a reason in the PR)",
    ]);
  });

  it("should report a number that went down as one to lower, not a failure", () => {
    // ARRANGE
    const measured = buildMeasured(7);

    // ACT
    const check = checkBaseline(BASELINE, measured);

    // ASSERT
    expect(check).toEqual({
      problems: [],
      lower: ["pg17.sourceMismatches went down from 10 to 7"],
    });
  });

  it("should reject a server with no stored numbers", () => {
    // ARRANGE
    const measured = { ...buildMeasured(10), server: "pg99" };

    // ACT
    const check = checkBaseline(BASELINE, measured);

    // ASSERT
    expect(check.problems).toEqual([
      "pg99.neverNull: no value in baseline.json (measured 4)",
      "pg99.uncaughtDropNull: no value in baseline.json (measured 3)",
      "pg99.uncaughtWidenToString: no value in baseline.json (measured 2)",
      "pg99.uncaughtDropArray: no value in baseline.json (measured 1)",
      "pg99.builtinMismatches: no value in baseline.json (measured 0)",
      "pg99.sourceMismatches: no value in baseline.json (measured 10)",
      "pg99.outerJoinMismatches: no value in baseline.json (measured 0)",
    ]);
  });
});

describe("updateBaseline", () => {
  it("should keep a number that went up", () => {
    // ARRANGE
    const measured = buildMeasured(12);

    // ACT
    const next = updateBaseline(BASELINE, measured);

    // ASSERT
    expect(next).toEqual(BASELINE);
  });

  it("should lower a number that went down", () => {
    // ARRANGE
    const measured = buildMeasured(7);

    // ACT
    const next = updateBaseline(BASELINE, measured);

    // ASSERT
    expect(next.sourceMismatches.pg17).toBe(7);
  });

  it("should add a server it has no numbers for", () => {
    // ARRANGE
    const measured = { ...buildMeasured(14), server: "pg18" };

    // ACT
    const next = updateBaseline(BASELINE, measured);

    // ASSERT
    expect(next.sourceMismatches.pg18).toBe(14);
  });
});

function buildMeasured(sourceMismatches: number): Measured {
  return {
    server: "pg17",
    counts: {
      sourceMismatches,
      neverNull: 4,
      uncaughtDropNull: 3,
      uncaughtWidenToString: 2,
      uncaughtDropArray: 1,
      builtinMismatches: 0,
      outerJoinMismatches: 0,
    },
  };
}
