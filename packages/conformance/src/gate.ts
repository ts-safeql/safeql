import { resolveSuite } from "./group-file.ts";
import type { ReferenceReport } from "./reference-check.ts";
import type { GroupResult, StatementResult } from "./runner.ts";
import { type CheckId, FAILING_CHECKS } from "./soundness/check.ts";
import type { Mutation } from "./soundness/mutants.ts";
import { type StatementSoundness, findViolation } from "./soundness/run.ts";

export const ANALYSIS_CHECKS = ["builtin", "source", "outerJoin"] as const;

export type AnalysisCheck = (typeof ANALYSIS_CHECKS)[number];

interface CheckedStatement {
  readonly suite: string;
  readonly soundness: StatementSoundness;
}

interface SuiteSoundness {
  readonly suite: string;
  readonly statements: number;
  readonly unchecked: number;
  readonly unsound: number;
  readonly byCheck: Readonly<Partial<Record<CheckId, number>>>;
  readonly assumed: number;
}

interface NeverNullStatement {
  readonly id: string;
  readonly columns: readonly string[];
}

export class CorpusResultsReader {
  private readonly results: readonly GroupResult[];

  constructor(results: readonly GroupResult[]) {
    this.results = results;
  }

  isFullRun(groupCount: number): boolean {
    const counted = this.results.filter((result) => {
      return result.status === "skipped"
        ? result.cause === "server-version"
        : result.status === "checked";
    });

    return counted.length === groupCount;
  }

  collectReferenceReports(): ReferenceReport[] {
    return this.results.flatMap((result) => {
      return result.status === "checked" ? [result.references] : [];
    });
  }

  listAnalysisMismatches(check: AnalysisCheck): string[] {
    return this.results.flatMap((result) => {
      return result.status === "checked" ? result.analysis[check] : [];
    });
  }

  countAnalyzed(kind: "statements" | "cited" | "unchecked"): number {
    return this.results.reduce((sum, result) => {
      return sum + (result.status === "checked" ? result.analysis[kind] : 0);
    }, 0);
  }

  countReferences(kind: "checked" | "unresolved" | "undescribed"): number {
    return this.collectReferenceReports().reduce((total, report) => total + report[kind], 0);
  }

  listNeverNull(): NeverNullStatement[] {
    const statements = this.results.flatMap((result) => {
      return result.status === "checked"
        ? result.statements.flatMap((statement) => {
            const columns = listUnexplainedNeverNull(statement);
            return columns.length === 0 ? [] : [{ id: statement.id, columns }];
          })
        : [];
    });

    return statements.toSorted((a, b) => a.id.localeCompare(b.id));
  }

  countNeverNull(): number {
    return this.listNeverNull().reduce((sum, statement) => sum + statement.columns.length, 0);
  }

  listUncaught(mutation: Mutation): string[] {
    const ids = this.results.flatMap((result) => {
      return result.status === "checked"
        ? result.statements
            .filter((statement) => statement.soundness.uncaughtMutations.includes(mutation))
            .map((statement) => statement.id)
        : [];
    });

    return ids.toSorted((a, b) => a.localeCompare(b));
  }

  buildSoundnessBySuite(): SuiteSoundness[] {
    const bySuite = Map.groupBy(this.collectCheckedStatements(), (statement) => statement.suite);
    return [...bySuite].map(([suite, group]) => buildSuiteSoundness(suite, group));
  }

  private collectCheckedStatements(): CheckedStatement[] {
    return this.results.flatMap((result) => {
      return result.status === "checked"
        ? result.statements.map((statement) => ({
            suite: resolveSuite(result.groupId),
            soundness: statement.soundness,
          }))
        : [];
    });
  }
}

export function describeViolation(statement: StatementResult): string | null {
  return findViolation(statement.soundness)?.example ?? null;
}

function listUnexplainedNeverNull(statement: StatementResult): string[] {
  return statement.soundness.neverNull.filter((column) => {
    return !statement.expectedNeverNull.includes(column);
  });
}

export function listStaleNeverNullReasons(statement: StatementResult): string[] {
  return statement.expectedNeverNull.filter((column) => {
    return !statement.soundness.neverNull.includes(column);
  });
}

export function formatNeverNullLine({ id, columns }: NeverNullStatement): string {
  return `never null: ${id}: ${columns.join(", ")}`;
}

export function formatSoundnessLine(summary: SuiteSoundness): string {
  const checks = Object.entries(summary.byCheck)
    .map(([check, count]) => `${check} ${count}`)
    .join(", ");

  return `${summary.suite}: ${summary.unsound} of ${summary.statements} statements unsound${checks === "" ? "" : ` (${checks})`}, ${summary.assumed} with an assumption refuted, ${summary.unchecked} never ran`;
}

function buildSuiteSoundness(
  suite: string,
  statements: readonly CheckedStatement[],
): SuiteSoundness {
  const byCheck: Partial<Record<CheckId, number>> = Object.fromEntries(
    FAILING_CHECKS.map((check) => {
      const count = statements.filter((statement) => hasFailedCheck(statement, check)).length;
      return [check, count] as const;
    }).filter(([, count]) => count > 0),
  );

  return {
    suite,
    statements: statements.length,
    unchecked: statements.filter((statement) => statement.soundness.ran === 0).length,
    unsound: statements.filter(isUnsound).length,
    byCheck,
    assumed: statements.filter((statement) => hasFailedCheck(statement, "assumed")).length,
  };
}

function hasFailedCheck(statement: CheckedStatement, check: CheckId): boolean {
  return statement.soundness.findings.some((finding) => finding.check === check);
}

function isUnsound(statement: CheckedStatement): boolean {
  return findViolation(statement.soundness) !== undefined;
}
