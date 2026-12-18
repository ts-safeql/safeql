import dedent from "dedent";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CORPUS_ROOT, CorpusDirectoryHandle } from "./corpus.ts";
import { SUITE } from "./group-file.ts";
import { checkCorpus } from "./verify.ts";

const copies: string[] = [];

afterEach(() => {
  for (const dir of copies.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("checkCorpus", () => {
  const MATRIX_FILE = `${SUITE.matrix}.sql`;

  it("should find no problems in the corpus", () => {
    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(CORPUS_ROOT));

    // ASSERT
    expect(report.problems).toEqual([]);
  });

  it("should report a case added without raising the count of its suite", () => {
    // ARRANGE
    const root = createCorpusCopy();
    const { counts } = checkCorpus(new CorpusDirectoryHandle(root));
    const file = path.join(root, "safeql/basics/select-table-columns.sql");

    fs.appendFileSync(
      file,
      `\n${dedent`
        --# then an added case
        select 1
      `}\n`,
    );

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(
      `safeql statements: ${counts.safeql + 1}, expected ${counts.safeql}`,
    );
  });

  it("should report a column-0 comment inside SQL, which would end the statement early", () => {
    // ARRANGE
    const root = createCorpusCopy();
    const file = path.join(root, MATRIX_FILE);
    const text = fs.readFileSync(file, "utf8");

    fs.writeFileSync(file, text.replace(/^--# then .*\n/m, "$&-- edited\n"));

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems.join("\n")).toContain(
      "a line starting with -- at column 0 ends the SQL; indent comments inside SQL",
    );
  });

  it("should report a group file in another form than formatGroup writes", () => {
    // ARRANGE
    const root = createCorpusCopy();
    const file = path.join(root, MATRIX_FILE);

    fs.writeFileSync(
      file,
      fs.readFileSync(file, "utf8").replace("\n\n--# then ", "\n\n\n--# then "),
    );

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(`${SUITE.matrix}.sql: not in the form formatGroup writes`);
  });

  it("should report a file that is not a group", () => {
    // ARRANGE
    const root = createCorpusCopy();
    fs.mkdirSync(path.join(root, SUITE.matrix), { recursive: true });
    fs.writeFileSync(path.join(root, SUITE.matrix, "setup.sql"), "select 1\n");

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(`${SUITE.matrix}/setup.sql: not a group file`);
  });
});

describe("checkCorpus on a group's expected lines", () => {
  it("should report a type cut off before ' | '", () => {
    // ARRANGE
    const root = createCorpus(dedent`
      --# when a
      --# then b
      select 1
      --> { n: number[]
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(
      "safeql/area/base › when a › then b: unbalanced braces, brackets or parentheses: { n: number[]",
    );
  });

  it("should report trailing whitespace in any expected type or unchecked reason", () => {
    // ARRANGE
    const caseLines = dedent`
      --# when a
      --# then b
      select 1
      --> { n: number }
    `;

    const root = createCorpus(`${caseLines}\n--~ [pg18] runtime error: division by zero `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(
      "safeql/area/base › when a › then b: line ends in whitespace: runtime error: division by zero ",
    );
  });
});

describe("checkCorpus on a group's titles", () => {
  it("should report a then that calls a column nullable over a type with no | null", () => {
    // ARRANGE
    const root = createCorpus(dedent`
      --# when a
      --# then the name is nullable
      select 1
      --> { name: string }
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(
      "safeql/area/base › when a › then the name is nullable: the then says nullable, and the type has no | null",
    );
  });

  it("should report a then that calls a column non-null over a type with | null", () => {
    // ARRANGE
    const root = createCorpus(dedent`
      --# when a
      --# then the name is not nullable
      select 1
      --> { name: string }
      --> [pg18] { name: string | null }
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(
      "safeql/area/base › when a › then the name is not nullable: the then says non-null, and the type has | null",
    );
  });

  it("should check only the column a then names, when it names exactly one", () => {
    // ARRANGE
    const root = createCorpus(dedent`
      --# when a
      --# then id is non-null
      select 1
      --> { id: number; nickname: string | null }

      --# then nickname is non-null
      select 2
      --> { id: number; nickname: string | null }

      --# then id and nickname are non-null
      select 3
      --> { id: number; nickname: string | null }
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));
    const titleProblems = report.problems.filter((problem) => problem.includes("the then says"));

    // ASSERT
    expect(titleProblems).toEqual([
      "safeql/area/base › when a › then nickname is non-null: the then says non-null, and the type has | null",
      "safeql/area/base › when a › then id and nickname are non-null: the then says non-null, and the type has | null",
    ]);
  });

  it("should check only the column a then names when another version expects an error", () => {
    // ARRANGE
    const root = createCorpus(dedent`
      --# when a
      --# then id is non-null
      select 1
      --> { id: number; nickname: string | null }
      --> [pg18] !! undefined-column: column "id" does not exist
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));
    const titleProblems = report.problems.filter((problem) => problem.includes("the then says"));

    // ASSERT
    expect(titleProblems).toEqual([]);
  });

  it("should accept a then that says nullable over a case that only expects an error", () => {
    // ARRANGE
    const root = createCorpus(dedent`
      --# when a
      --# then a nullable value is rejected
      select 1
      --> !! not-null-violation: null value in column "id"
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));
    const titleProblems = report.problems.filter((problem) => problem.includes("the then says"));

    // ASSERT
    expect(titleProblems).toEqual([]);
  });

  it("should read a column inside a nested or quoted type as part of its own column", () => {
    // ARRANGE
    const root = createCorpus(dedent`
      --# when a
      --# then j is non-null
      select 1
      --> { j: { 'a; b': string | null }; k: number | null }
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(
      "safeql/area/base › when a › then j is non-null: the then says non-null, and the type has | null",
    );
  });

  it("should report a title of 80 characters or more", () => {
    // ARRANGE
    const then = "x".repeat(75);

    const root = createCorpus(dedent`
      --# when a
      --# then ${then}
      select 1
      --> { n: number }
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(
      `safeql/area/base › when a › then ${then}: title has 80 or more characters: then ${then}`,
    );
  });
});

describe("checkCorpus on a group it cannot read", () => {
  it("should report a column-0 comment inside SQL with its line", () => {
    // ARRANGE
    const root = createCorpus(dedent`
      --# when w
      --# then a
      select 1
      -- note
      from t
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(
      "safeql/area/base.sql:4: a line starting with -- at column 0 ends the SQL; indent comments inside SQL",
    );
  });

  it("should report SQL after a case's expected lines", () => {
    // ARRANGE
    const root = createCorpus(dedent`
      --# when w
      --# then a
      select 1
      --> none
      from t
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(
      "safeql/area/base.sql:5: SQL after the expected lines of then a",
    );
  });

  it("should report a header below the setup", () => {
    // ARRANGE
    const root = createCorpus(dedent`
      --# setup
      select 1
      --# min_version 170000
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(
      "safeql/area/base.sql:3: --# min_version belongs above --# setup and the cases",
    );
  });

  it("should report a then outside a when", () => {
    // ARRANGE
    const root = createCorpus(dedent`
      --# then a
      select 1
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain("safeql/area/base.sql:1: --# then comes after a --# when");
  });

  it("should report a when with no then, between cases or at the end", () => {
    // ARRANGE
    const between = createCorpus(dedent`
      --# when w

      --# when v
      --# then a
      select 1
    `);

    const atTheEnd = createCorpus(dedent`
      --# when w
      --# then a
      select 1

      --# when v
    `);

    // ACT
    const betweenReport = checkCorpus(new CorpusDirectoryHandle(between));
    const atTheEndReport = checkCorpus(new CorpusDirectoryHandle(atTheEnd));

    // ASSERT
    expect(betweenReport.problems).toContain("safeql/area/base.sql:3: when w has no --# then");
    expect(atTheEndReport.problems).toContain("safeql/area/base.sql:5: when v has no --# then");
  });

  it("should report a when written twice", () => {
    // ARRANGE
    const root = createCorpus(dedent`
      --# when w
      --# then a
      select 1

      --# when v
      --# then a
      select 2

      --# when w
    `);

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain("safeql/area/base.sql:9: when w comes twice");
  });

  it("should report a then written twice under one when, but not under two", () => {
    // ARRANGE
    const underOne = createCorpus(dedent`
      --# when w
      --# then a
      select 1

      --# then a
      select 2
    `);

    const underTwo = createCorpus(dedent`
      --# when w
      --# then a
      select 1
      --> { "?column?": number }

      --# when v
      --# then a
      select 2
      --> { "?column?": number }
    `);

    // ACT
    const underOneReport = checkCorpus(new CorpusDirectoryHandle(underOne));
    const underTwoReport = checkCorpus(new CorpusDirectoryHandle(underTwo));
    const underTwoProblems = underTwoReport.problems.filter((problem) => problem.includes("area"));

    // ASSERT
    expect(underOneReport.problems).toContain(
      "safeql/area/base.sql:5: then a comes twice under when w",
    );

    expect(underTwoProblems).toEqual([]);
  });

  it("should report a when or then with no title, or with space around it", () => {
    // ARRANGE
    const emptyWhen = createCorpus("--# when ");

    const spacedThen = createCorpus(dedent`
      --# when w
      --# then  a
      select 1
    `);

    // ACT
    const emptyWhenReport = checkCorpus(new CorpusDirectoryHandle(emptyWhen));
    const spacedThenReport = checkCorpus(new CorpusDirectoryHandle(spacedThen));

    // ASSERT
    expect(emptyWhenReport.problems).toContain(
      "safeql/area/base.sql:1: --# when needs a title with no space around it",
    );

    expect(spacedThenReport.problems).toContain(
      "safeql/area/base.sql:2: --# then needs a title with no space around it",
    );
  });

  it("should report options that are not JSON with their line", () => {
    // ARRANGE
    const root = createCorpus('--# options {"checkUnions":');

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain("safeql/area/base.sql:1: --# options holds no JSON object");
  });

  it("should report an option the runner does not read, which would change nothing", () => {
    // ARRANGE
    const root = createCorpus('--# options {"checkUnion":true}');

    // ACT
    const report = checkCorpus(new CorpusDirectoryHandle(root));

    // ASSERT
    expect(report.problems).toContain(
      "safeql/area/base.sql:1: --# options holds unknown keys: checkUnion",
    );
  });
});

function createCorpus(group: string): string {
  const root = createCorpusCopy();
  fs.mkdirSync(path.join(root, "safeql/area"));
  fs.writeFileSync(path.join(root, "safeql/area/base.sql"), `${group}\n`);
  return root;
}

function createCorpusCopy(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-corpus-"));
  fs.cpSync(CORPUS_ROOT, dir, { recursive: true });
  copies.push(dir);
  return dir;
}
