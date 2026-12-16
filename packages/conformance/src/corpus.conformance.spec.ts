import {
  type ExpectStatic,
  type TestContext,
  afterAll,
  beforeAll,
  describe,
  expect,
  inject,
  it,
  test,
} from "vitest";
import {
  BASELINE_PATH,
  buildServerKey,
  checkBaseline,
  loadBaseline,
  updateBaseline,
  writeBaseline,
} from "./baseline.ts";
import { CORPUS_ROOT, CorpusDirectoryHandle } from "./corpus.ts";
import {
  ANALYSIS_CHECKS,
  CorpusResultsReader,
  describeViolation,
  formatNeverNullLine,
  formatSoundnessLine,
  listStaleNeverNullReasons,
} from "./gate.ts";
import {
  type CorpusRunHandle,
  type GroupResult,
  type StatementResult,
  openCorpusRun,
} from "./runner.ts";
import { MUTATIONS } from "./soundness/mutants.ts";

const { url, update, poolSize } = inject("conformance");
const directory = new CorpusDirectoryHandle(CORPUS_ROOT);
const groups = directory.loadGroups();
const results = new Map<string, GroupResult>();
let corpus: CorpusRunHandle | undefined;

beforeAll(async () => {
  corpus = await openCorpusRun({
    corpus: directory,
    url,
    env: process.env,
    update,
    poolSize,
  });
});

afterAll(async () => {
  await corpus?.close();
});

for (const group of groups) {
  describe.concurrent(group.id, () => {
    let result: GroupResult | undefined;

    beforeAll(async () => {
      result = await getCorpus().checkGroup(group);
      results.set(group.id, result);

      if (result.status === "failed") {
        throw new Error(result.problem);
      }
    });

    const sections = Map.groupBy(
      group.cases.map((entry, index) => ({ entry, index })),
      ({ entry }) => entry.when,
    );

    for (const [when, cases] of sections) {
      describe(`when ${when}`, () => {
        for (const { entry, index } of cases) {
          const then = `then ${entry.then}`;

          test(then, (context) => {
            // ARRANGE
            const { expect: expectInTest } = context;

            // ACT
            const statement = getStatementOrSkip({ context, result, index });

            // ASSERT
            assertStatement(expectInTest, statement);
          });
        }
      });
    }
  });
}

describe("gate", () => {
  it("should keep every ratcheted count within baseline.json", (context) => {
    // ARRANGE
    const reader = new CorpusResultsReader(listFullRunResults(context));
    const baseline = loadBaseline(BASELINE_PATH);

    const measured = {
      server: buildServerKey(getCorpus().serverMajor),
      counts: {
        neverNull: reader.countNeverNull(),
        uncaughtDropNull: reader.listUncaught("drop-null").length,
        uncaughtWidenToString: reader.listUncaught("widen-to-string").length,
        uncaughtDropArray: reader.listUncaught("drop-array").length,
        builtinMismatches: reader.listAnalysisMismatches("builtin").length,
        sourceMismatches: reader.listAnalysisMismatches("source").length,
        outerJoinMismatches: reader.listAnalysisMismatches("outerJoin").length,
      },
    };

    // ACT
    const check = checkBaseline(baseline, measured);

    if (process.env.CONFORMANCE_UPDATE_BASELINE === "1") {
      writeBaseline(BASELINE_PATH, updateBaseline(baseline, measured));
    }

    console.log(
      [
        ...reader.listNeverNull().map(formatNeverNullLine),
        ...MUTATIONS.flatMap((mutation) => {
          return reader.listUncaught(mutation).map((id) => `uncaught ${mutation}: ${id}`);
        }),
        ...ANALYSIS_CHECKS.flatMap((check) => {
          return reader
            .listAnalysisMismatches(check)
            .map((line) => `postgres analysis ${check}: ${line}`);
        }),
        `postgres analysis: ${reader.countAnalyzed("statements")} statements and ${reader.countAnalyzed("cited")} built-in calls compared, ${reader.countAnalyzed("unchecked")} casts without a call to compare`,
        ...Object.entries(measured.counts).map(([count, value]) => {
          return `baseline ${measured.server}.${count}: ${value}`;
        }),
        ...check.lower.map((line) => `baseline can go down: ${line}`),
      ].join("\n"),
    );

    // ASSERT
    expect(check.problems).toEqual([]);
  });

  it("should resolve every column reference the way PostgreSQL reads it", (context) => {
    // ARRANGE
    const reader = new CorpusResultsReader(listFullRunResults(context));

    // ACT
    const mismatches = reader.collectReferenceReports().flatMap((report) => report.mismatches);

    console.log(
      `reference check: ${reader.countReferences("checked")} references compared, ${reader.countReferences("unresolved")} the engine does not resolve, ${reader.countReferences("undescribed")} not in the parse tree, ${mismatches.length} mismatches`,
    );

    // ASSERT
    expect(mismatches).toEqual([]);
  });

  afterAll(() => {
    if (isFullRun()) {
      const summaries = new CorpusResultsReader([...results.values()]).buildSoundnessBySuite();

      console.log(
        summaries.map((summary) => `soundness ${formatSoundnessLine(summary)}`).join("\n"),
      );
    }
  });
});

function getCorpus(): CorpusRunHandle {
  if (corpus === undefined) {
    throw new Error("the corpus run did not open");
  }

  return corpus;
}

type GetStatementOrSkipOptions = {
  context: TestContext;
  result: GroupResult | undefined;
  index: number;
};

function getStatementOrSkip({
  context,
  result,
  index,
}: GetStatementOrSkipOptions): StatementResult {
  if (result?.status === "checked") {
    return result.statements[index];
  }

  return context.skip(result?.status === "skipped" ? result.reason : undefined);
}

function listFullRunResults(context: TestContext): GroupResult[] {
  if (update) {
    return context.skip("-u writes the expected types; run without it for the gate");
  }

  if (!isFullRun()) {
    return context.skip("the gate needs every group, and this run left some out or failed");
  }

  return [...results.values()];
}

function isFullRun(): boolean {
  return !update && new CorpusResultsReader([...results.values()]).isFullRun(groups.length);
}

function assertStatement(expect: ExpectStatic, statement: StatementResult): void {
  expect
    .soft(statement.unchecked, "why the statement does not run on an empty database")
    .toBe(statement.expectedUnchecked);

  expect.soft(statement.unknownColumns, "columns typed unknown").toEqual([]);

  expect
    .soft(listStaleNeverNullReasons(statement), "never-null reasons for columns that returned NULL")
    .toEqual([]);

  expect.soft(statement.actual.join("\n"), "inferred type").toBe(statement.expected.join("\n"));

  const violation = describeViolation(statement);

  if (violation !== null) {
    expect.fail(`the seeded run returned a value that doesn't fit the inferred type: ${violation}`);
  }
}
