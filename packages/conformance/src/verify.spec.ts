import dedent from "dedent";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CorpusDirectoryHandle } from "./corpus.ts";
import { SUITE } from "./group-file.ts";
import { checkCorpus } from "./verify.ts";

const copies: string[] = [];

afterEach(() => {
  for (const dir of copies.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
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
  fs.mkdirSync(path.join(dir, SUITE.safeql));
  copies.push(dir);
  return dir;
}
