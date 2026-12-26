import { expect, it } from "vitest";
import { CorpusResultsReader } from "./gate.ts";
import type { GroupResult } from "./runner.ts";

it("should not take a run with a failed or missing group as a full run", () => {
  // ARRANGE
  const older: GroupResult = { groupId: "a", status: "skipped", reason: "needs a later version" };
  const failed: GroupResult = { groupId: "b", status: "failed", problem: "setup failed" };
  const runs = [[older, older], [older, failed], [older]];

  // ACT
  const full = runs.map((results) => new CorpusResultsReader(results).isFullRun(2));

  // ASSERT
  expect(full).toEqual([true, false, false]);
});
