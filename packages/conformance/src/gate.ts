import type { StatementResult } from "./runner.ts";
import { findViolation } from "./soundness/run.ts";

export function describeViolation(statement: StatementResult): string | null {
  return findViolation(statement.soundness)?.example ?? null;
}

export function listStaleNeverNullReasons(statement: StatementResult): string[] {
  return statement.expectedNeverNull.filter((column) => {
    return !statement.soundness.neverNull.includes(column);
  });
}
