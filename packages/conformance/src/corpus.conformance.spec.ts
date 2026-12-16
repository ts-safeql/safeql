import {
  type ExpectStatic,
  type TestContext,
  afterAll,
  beforeAll,
  describe,
  inject,
  test,
} from "vitest";
import { CORPUS_ROOT, CorpusDirectoryHandle } from "./corpus.ts";
import { describeViolation, listStaleNeverNullReasons } from "./gate.ts";
import {
  type CorpusRunHandle,
  type GroupResult,
  type StatementResult,
  openCorpusRun,
} from "./runner.ts";

const { url, update, poolSize } = inject("conformance");
const directory = new CorpusDirectoryHandle(CORPUS_ROOT);
const groups = directory.loadGroups();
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
