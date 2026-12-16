import { expect, it } from "vitest";
import { CorpusResultsReader } from "./gate.ts";
import type { GroupResult } from "./runner.ts";

const SKIPPED = { groupId: "a", status: "skipped", reason: "not available here" } as const;

it("should not take a run with a failed, uninstalled or missing group as a full run", () => {
  // ARRANGE
  const older: GroupResult = { ...SKIPPED, cause: "server-version" };
  const uninstalled: GroupResult = { ...SKIPPED, cause: "missing-extension" };
  const failed: GroupResult = { groupId: "b", status: "failed", problem: "setup failed" };
  const runs = [[older, older], [older, uninstalled], [older, failed], [older]];

  // ACT
  const full = runs.map((results) => new CorpusResultsReader(results).isFullRun(2));

  // ASSERT
  expect(full).toEqual([true, false, false, false]);
});
