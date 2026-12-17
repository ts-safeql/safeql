import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { loadModule, parseSync } from "libpg-query";
import { beforeAll, describe, expect, it } from "vitest";
import { ParseError, parse } from "../src/index";
import { type JsonValue, TREE_DIFFERENCES, toLibpgQueryShape } from "./differences";
import { readRegressionFiles } from "./regression-files";
import { splitStatements } from "./statements";

type Position = number | null | typeof FIRST_OR_NONE;

type Outcome =
  { readonly tree: JsonValue } | { readonly error: string; readonly position: Position };

interface Text {
  readonly source: string;
  readonly sql: string;
}

interface Comparison {
  readonly text: Text;
  readonly sameVerdict: boolean;
  readonly sameTree: boolean;
  readonly differences: readonly string[];
}

interface Outcomes {
  readonly expected: Outcome;
  readonly actual: Outcome;
}

const CORPUS = join(import.meta.dirname, "../../conformance/corpus");
const REGRESSION_TAG = "REL_18_7";
const FIRST_OR_NONE = "the first character or none";
const NEWER_THAN_LIBPG_QUERY = /^--# min_version 19/m;
const PARAMETER_FOLLOWED_BY_LETTERS = /\$\d+[A-Za-z_]/;

describe("parse compared with libpg-query", () => {
  let comparisons: Comparison[] = [];

  beforeAll(async () => {
    await loadModule();
    const texts = [...readCorpusTexts(), ...(await readRegressionTexts())];
    comparisons = texts.map(compare);
  }, 300_000);

  it("should read the conformance corpus and PostgreSQL's regression statements", () => {
    // ACT
    const count = comparisons.length;

    // ASSERT
    expect(count).toBeGreaterThan(50_000);
  });

  it("should accept and reject every statement as libpg-query does", () => {
    // ACT
    const mismatches = comparisons.filter((comparison) => !comparison.sameVerdict);

    // ASSERT
    expect(mismatches).toEqual([]);
  });

  it("should build the trees libpg-query builds, apart from PostgreSQL 19's changes", () => {
    // ACT
    const mismatches = comparisons.filter((comparison) => !comparison.sameTree);

    // ASSERT
    const used = new Set(comparisons.flatMap((comparison) => comparison.differences));
    const unused = TREE_DIFFERENCES.filter((difference) => !used.has(difference.reason));

    expect(mismatches).toEqual([]);
    expect(unused).toEqual([]);
  });
});

function compare(text: Text): Comparison {
  const expected = readWithLibpgQuery(text.sql);
  const actual = readWithParser(text.sql);
  const used = new Set<string>();

  return {
    text,
    sameVerdict: isSameVerdict(text.sql, { expected, actual }),
    sameTree: isSameTree({ expected, actual }, used),
    differences: [...used],
  };
}

function readWithLibpgQuery(sql: string): Outcome {
  try {
    return { tree: parseSync(sql).stmts as JsonValue };
  } catch (error) {
    const { message, sqlDetails } = error as {
      message: string;
      sqlDetails?: { cursorPosition: number };
    };

    if (sqlDetails === undefined) {
      return { error: message, position: null };
    }

    return {
      error: message,
      position: sqlDetails.cursorPosition === 0 ? FIRST_OR_NONE : sqlDetails.cursorPosition + 1,
    };
  }
}

function readWithParser(sql: string): Outcome {
  try {
    return { tree: parse(sql).stmts as JsonValue };
  } catch (error) {
    if (!(error instanceof ParseError)) {
      throw error;
    }

    return { error: error.message, position: error.position };
  }
}

function isSameVerdict(sql: string, { expected, actual }: Outcomes): boolean {
  if ("tree" in expected && "tree" in actual) {
    return true;
  }

  if ("tree" in expected && "error" in actual) {
    return (
      actual.error.startsWith("trailing junk after parameter") &&
      PARAMETER_FOLLOWED_BY_LETTERS.test(sql)
    );
  }

  if ("error" in expected && "error" in actual) {
    return (
      expected.error === actual.error &&
      expected.position === getComparablePosition(expected.position, actual.position)
    );
  }

  return false;
}

function isSameTree({ expected, actual }: Outcomes, used: Set<string>): boolean {
  if (!("tree" in expected && "tree" in actual)) {
    return true;
  }

  return JSON.stringify(expected.tree) === JSON.stringify(toLibpgQueryShape(actual.tree, used));
}

function getComparablePosition(expected: Position, actual: Position): Position {
  return expected === FIRST_OR_NONE && (actual === 1 || actual === null) ? FIRST_OR_NONE : actual;
}

function readCorpusTexts(): Text[] {
  return listFiles(CORPUS).flatMap((file) => {
    const source = relative(CORPUS, file);
    const text = readFileSync(file, "utf8");

    if (NEWER_THAN_LIBPG_QUERY.test(text)) {
      return [];
    }

    return text
      .split(/^--[#>].*$/m)
      .map((block) => block.trim())
      .filter((sql) => sql !== "")
      .map((sql) => ({ source, sql }));
  });
}

async function readRegressionTexts(): Promise<Text[]> {
  const files = await readRegressionFiles(REGRESSION_TAG);

  return [...files].flatMap(([name, text]) => {
    return splitStatements(text).map((sql) => ({ source: name, sql }));
  });
}

function listFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return listFiles(path);
    }

    return entry.name.endsWith(".sql") ? [path] : [];
  });
}
