import type { CorpusDirectoryHandle } from "./corpus.ts";
import { type Case, type Group, SUITE, buildCaseAddress, resolveSuite } from "./group-file.ts";

type CorpusCounts = {
  safeql: number;
  matrix: number;
};

type VerifyReport = {
  counts: CorpusCounts;
  problems: string[];
};

export function checkCorpus(corpus: CorpusDirectoryHandle): VerifyReport {
  const { groups, problems } = corpus.loadCorpus();
  const counts = countCorpus(groups);

  return {
    counts,
    problems: [
      ...problems,
      ...checkExpectedLines(groups),
      ...checkTitles(groups),
      ...checkExpectedCounts(counts),
    ],
  };
}

export function formatCounts(counts: CorpusCounts): string {
  return [`safeql ${counts.safeql}`, `matrix ${counts.matrix}`].join(", ");
}

function checkExpectedLines(groups: readonly Group[]): string[] {
  return groups.flatMap((group) => {
    return group.cases.flatMap((entry) => {
      const address = buildCaseAddress(group, entry);

      return [
        ...[...entry.expected, ...entry.versionExpected.map((version) => version.line)],
        ...[
          entry.unchecked,
          ...entry.versionUnchecked.map((version) => version.reason),
          ...entry.neverNull.map((never) => never.reason),
        ].map((reason) => ({ reason })),
      ].flatMap((line) => {
        return typeof line === "string"
          ? checkLine({ address, line, isType: true })
          : checkLine({ address, line: line.reason, isType: false });
      });
    });
  });
}

function checkTitles(groups: readonly Group[]): string[] {
  return groups.flatMap((group) => {
    return group.cases.flatMap((entry) => {
      const address = buildCaseAddress(group, entry);
      return listTitleProblems(entry).map((problem) => `${address}: ${problem}`);
    });
  });
}

const MAX_TITLE_LENGTH = 80;

function listTitleProblems(entry: Case): string[] {
  const expected = [...entry.expected, ...entry.versionExpected.map((version) => version.line)];
  const types = expected.filter((type) => !type.startsWith("!!"));
  const named = types.map((type) => listNamedColumnTypes(type, entry.then));
  const checked = named.every((columns) => columns.length === 1) ? named.flat() : types;
  const hasNull = checked.some((type) => type.includes("| null"));

  const checks = [
    ...[`when ${entry.when}`, `then ${entry.then}`].map((title) => ({
      failed: title.length >= MAX_TITLE_LENGTH,
      problem: `title has ${MAX_TITLE_LENGTH} or more characters: ${title}`,
    })),
    {
      failed: /(?<!non-|not )\bnullable\b/i.test(entry.then) && types.length > 0 && !hasNull,
      problem: "the then says nullable, and the type has no | null",
    },
    {
      failed: /\b(?:non-|not )null(?:able)?\b/i.test(entry.then) && hasNull,
      problem: "the then says non-null, and the type has | null",
    },
  ];

  return checks.filter((check) => check.failed).map((check) => check.problem);
}

function listNamedColumnTypes(type: string, then: string): string[] {
  const fields = type.startsWith("{") ? splitTopLevel(type.slice(1, -1), ";") : [];

  return fields.flatMap((field) => {
    const [key = "", ...rest] = splitTopLevel(field, ":");
    const name = key.trim().replace(/^'(.*)'$/, "$1");
    const isNamed = name !== "" && new RegExp(`(?<!\\w)${quoteRegExp(name)}(?!\\w)`).test(then);
    return isNamed ? [rest.join(":")] : [];
  });
}

function splitTopLevel(text: string, separator: string): string[] {
  const parts = [""];
  let depth = 0;
  let quoted = false;

  for (let index = 0; index < text.length; index++) {
    const char = text[index];

    if (quoted && char === "\\") {
      parts[parts.length - 1] += char + (text[index + 1] ?? "");
      index++;
      continue;
    }

    if (char === "'") {
      quoted = !quoted;
    }

    if (!quoted && "{[(".includes(char)) {
      depth++;
    }

    if (!quoted && "}])".includes(char)) {
      depth--;
    }

    if (!quoted && depth === 0 && char === separator) {
      parts.push("");
      continue;
    }

    parts[parts.length - 1] += char;
  }

  return parts;
}

function quoteRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function countCorpus(groups: readonly Group[]): CorpusCounts {
  const count = (suite: string) => {
    return groups
      .filter((group) => resolveSuite(group.id) === suite)
      .reduce((sum, group) => sum + group.cases.length, 0);
  };

  return {
    safeql: count(SUITE.safeql),
    matrix: count(SUITE.matrix),
  };
}

const EXPECTED = {
  safeql: 2106,
  matrix: 83,
} as const;

function checkExpectedCounts(counts: CorpusCounts): string[] {
  const exact: [string, number, number][] = [
    ["safeql statements", counts.safeql, EXPECTED.safeql],
    ["matrix statements", counts.matrix, EXPECTED.matrix],
  ];

  return exact
    .filter(([, actual, expected]) => actual !== expected)
    .map(([what, actual, expected]) => `${what}: ${actual}, expected ${expected}`);
}

type CheckLineOptions = { address: string; line: string | null; isType: boolean };

function checkLine({ address, line, isType }: CheckLineOptions): string[] {
  if (line === null) {
    return [];
  }

  if (/\s$/.test(line)) {
    return [`${address}: line ends in whitespace: ${line}`];
  }

  if (!isType || line.startsWith("!!") || hasBalancedBrackets(line)) {
    return [];
  }

  return [`${address}: unbalanced braces, brackets or parentheses: ${line}`];
}

const CLOSING: Readonly<Record<string, string>> = { "}": "{", "]": "[", ")": "(" };

function hasBalancedBrackets(type: string): boolean {
  const open: string[] = [];
  const unescaped = type.replace(/\\./g, "");
  const unquoted = unescaped.split("'").filter((_, index) => index % 2 === 0);

  for (const char of unquoted.join("")) {
    if ("{[(".includes(char)) {
      open.push(char);
      continue;
    }

    if (char in CLOSING && open.pop() !== CLOSING[char]) {
      return false;
    }
  }

  return open.length === 0;
}
