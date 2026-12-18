import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readHeaders } from "../generator/headers.ts";
import { HEADERS, POSTGRES_TAG, SYSTEM_CONSTANTS } from "../generator/inputs.ts";
import { readCheckedInput } from "../generator/sources.ts";
import { PG_VERSION_NUM } from "../src/generated/constants";
import { ParseError, parse } from "../src/index";
import { NodeJsonWriter } from "./node-json";
import { readNodeTexts } from "./node-text";
import { ServerParser, type ServerReading } from "./server-parser";
import { type SqlText, readCorpusTexts, readRegressionTexts } from "./sql-texts";

type Comparison = {
  readonly source: string;
  readonly sql: string;
  readonly verdict: string | null;
  readonly tree: string | null;
};

type ComparedText = {
  readonly text: SqlText;
  readonly reading: ServerReading;
  readonly writer: NodeJsonWriter;
};

type ComparedValue = {
  readonly expected: unknown;
  readonly actual: unknown;
  readonly path: string;
};

type ParserReading =
  { readonly tree: unknown } | { readonly error: string; readonly position: number | null };

const INTEGER_TEXT = /^[-+]?\d+$/;
const INT32_MIN = -(2 ** 31);
const INT32_MAX = 2 ** 31 - 1;

const INTEGER_KEYS: ReadonlyMap<string, string> = new Map([
  ["Float", "Integer"],
  ["fval", "ival"],
]);

const SERVER_URL =
  process.env.PARSER_DATABASE_URL ?? "postgres://postgres:postgres@localhost:55419/postgres";

describe("parse compared with PostgreSQL 19", () => {
  let server: ServerParser;
  let comparisons: Comparison[] = [];

  beforeAll(async () => {
    const texts = [
      ...readCorpusTexts(PG_VERSION_NUM),
      ...(await readRegressionTexts(POSTGRES_TAG)),
    ];

    const writer = new NodeJsonWriter(readHeaders(HEADERS.map(readCheckedInput), SYSTEM_CONSTANTS));
    server = await ServerParser.connect(SERVER_URL);
    const readings = await server.parseAll(texts.map((text) => text.sql));

    comparisons = texts.map((text, index) => {
      return compare({ text, reading: readings[index], writer });
    });
  }, 300_000);

  afterAll(async () => {
    await server?.close();
  });

  it("should read the conformance corpus and PostgreSQL 19's regression statements", () => {
    // ACT
    const count = comparisons.length;

    // ASSERT
    expect(count).toBeGreaterThan(50_000);
  });

  it("should accept and reject every statement as PostgreSQL does", () => {
    // ACT
    const mismatches = comparisons.filter((comparison) => comparison.verdict !== null);

    // ASSERT
    expect(mismatches.map(describeVerdict)).toEqual([]);
  });

  it("should build the trees PostgreSQL builds, with every field and location", () => {
    // ACT
    const mismatches = comparisons.filter((comparison) => comparison.tree !== null);

    // ASSERT
    expect(mismatches.map(describeTree)).toEqual([]);
  });
});

function compare({ text, reading, writer }: ComparedText): Comparison {
  const actual = readWithParser(text.sql);

  if ("tree" in reading) {
    if ("error" in actual) {
      return {
        ...text,
        verdict: `PostgreSQL accepts it, parse throws ${actual.error}`,
        tree: null,
      };
    }

    const [first, ...others] = readNodeTexts(reading.tree).map((tree) => {
      return findDifference({
        expected: writer.writeStatements(tree),
        actual: readAsPrinted(actual.tree),
        path: "stmts",
      });
    });

    return { ...text, verdict: null, tree: others.includes(null) ? null : first };
  }

  const verdict =
    "tree" in actual
      ? `PostgreSQL throws ${reading.error}, parse accepts it`
      : reading.error !== actual.error || reading.position !== actual.position
        ? `PostgreSQL throws ${reading.error} at ${reading.position}, parse throws ${actual.error} at ${actual.position}`
        : null;

  return { ...text, verdict, tree: null };
}

function readWithParser(sql: string): ParserReading {
  try {
    return { tree: parse(sql).stmts };
  } catch (error) {
    if (!(error instanceof ParseError)) {
      throw error;
    }

    return { error: error.message, position: error.position };
  }
}

function readAsPrinted(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(readAsPrinted);
  }

  if (typeof value !== "object" || value === null) {
    return value;
  }

  const { fval, ...fields } = Object.fromEntries(
    Object.entries(value).map(([key, field]) => {
      const read = readAsPrinted(field);
      const integerKey = INTEGER_KEYS.get(key);

      const readsAsInteger =
        integerKey !== undefined && typeof read === "object" && read !== null && !("fval" in read);

      return readsAsInteger ? [integerKey, read] : [key, read];
    }),
  );

  if (typeof fval !== "string" || !INTEGER_TEXT.test(fval)) {
    return fval === undefined ? fields : { ...fields, fval };
  }

  const number = Number(fval);

  if (number < INT32_MIN || number > INT32_MAX) {
    return { ...fields, fval };
  }

  return number === 0 ? fields : { ...fields, ival: number };
}

function findDifference({ expected, actual, path }: ComparedValue): string | null {
  if (typeof expected !== "object" || typeof actual !== "object" || !expected || !actual) {
    return expected === actual
      ? null
      : `${path}: PostgreSQL has ${JSON.stringify(expected)}, parse has ${JSON.stringify(actual)}`;
  }

  if (Array.isArray(expected) !== Array.isArray(actual)) {
    return `${path}: one is a list and the other is not`;
  }

  const expectedFields = new Map(Object.entries(expected));
  const actualFields = new Map(Object.entries(actual));

  for (const key of new Set([...expectedFields.keys(), ...actualFields.keys()])) {
    const difference = findDifference({
      expected: expectedFields.get(key),
      actual: actualFields.get(key),
      path: `${path}.${key}`,
    });

    if (difference !== null) {
      return difference;
    }
  }

  return null;
}

function describeVerdict({ source, sql, verdict }: Comparison): string {
  return `${source}: ${verdict}\n${sql}`;
}

function describeTree({ source, sql, tree }: Comparison): string {
  return `${source}: ${tree}\n${sql}`;
}
