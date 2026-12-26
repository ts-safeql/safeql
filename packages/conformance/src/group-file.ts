import { parseObject } from "./guards.ts";

interface NeverNullReason {
  readonly column: string;
  readonly reason: string;
}

export interface Case {
  readonly when: string;
  readonly then: string;
  readonly sql: string;
  readonly expected: readonly string[];
  readonly versionExpected: readonly { major: number; line: string }[];
  readonly unchecked: string | null;
  readonly versionUnchecked: readonly { major: number; reason: string | null }[];
  readonly neverNull: readonly NeverNullReason[];
}

export interface Group {
  readonly id: string;
  readonly notes: string;
  readonly minVersion: number | null;
  readonly maxVersion: number | null;
  readonly options: Readonly<Record<string, unknown>> | null;
  readonly setup: string;
  readonly cases: readonly Case[];
}

export function formatGroup(group: Group): string {
  const blocks = [
    ...(group.setup === "" ? [] : [[formatDirective("setup"), ...toTextLines(group.setup)]]),
    ...group.cases.map((entry, index) => buildCaseLines(entry, group.cases[index - 1])),
  ];

  const header = buildHeaderLines(group);
  const body = blocks.map((lines) => lines.join("\n")).join("\n\n");
  return `${[...(header.length === 0 ? [] : [header.join("\n")]), body].join("\n\n")}\n`;
}

const LINE = {
  directive: /^--# (?<keyword>\S+) ?(?<value>.*)$/,
  expected: /^--> (?:\[pg(?<major>\d+)\] )?(?<text>.*)$/,
  neverNull: /^--~ (?<column>.+?) is never null: (?<reason>.*)$/,
  unchecked: /^--~(?: \[pg(?<major>\d+)\])?(?: (?<text>.*))?$/,
  note: /^--(?: (?<text>.*))?$/,
};

const RUNS = "runs";
const OPTION_KEYS = ["arrayElements", "checkUnions", "fieldTransform", "overrides"];

function formatDirective(keyword: string, value?: string | number): string {
  return value === undefined ? `--# ${keyword}` : `--# ${keyword} ${value}`;
}

function formatExpected(line: string, major?: number): string {
  return major === undefined ? `--> ${line}` : `--> [pg${major}] ${line}`;
}

function formatUnchecked(reason: string, major?: number): string {
  return major === undefined ? `--~ ${reason}` : `--~ [pg${major}] ${reason}`;
}

function formatNeverNull({ column, reason }: NeverNullReason): string {
  return `--~ ${column} is never null: ${reason}`;
}

function formatNote(line: string): string {
  return line === "" ? "--" : `-- ${line}`;
}

function toTextLines(text: string): string[] {
  if (text === "") {
    return [];
  }

  if (!text.endsWith("\n")) {
    throw new Error(`text does not end in a newline: ${text}`);
  }

  return text.slice(0, -1).split("\n");
}

function buildCaseLines(entry: Case, previous: Case | undefined): string[] {
  return [
    ...(previous?.when === entry.when ? [] : [formatDirective("when", entry.when)]),
    formatDirective("then", entry.then),
    ...toTextLines(entry.sql),
    ...entry.expected.map((line) => formatExpected(line)),
    ...entry.versionExpected.map((v) => formatExpected(v.line, v.major)),
    ...(entry.unchecked === null ? [] : [formatUnchecked(entry.unchecked)]),
    ...entry.versionUnchecked.map((v) => formatUnchecked(v.reason ?? RUNS, v.major)),
    ...entry.neverNull.map(formatNeverNull),
  ];
}

function buildHeaderLines(group: Group): string[] {
  return [
    ...toTextLines(group.notes).map(formatNote),
    ...(group.minVersion === null ? [] : [formatDirective("min_version", group.minVersion)]),
    ...(group.maxVersion === null ? [] : [formatDirective("max_version", group.maxVersion)]),
    ...(group.options === null ? [] : [formatDirective("options", JSON.stringify(group.options))]),
  ];
}

type OpenCase = {
  -readonly [K in keyof Case]: Case[K] extends readonly (infer T)[] ? T[] : Case[K];
};

type Header = { -readonly [K in "minVersion" | "maxVersion" | "options"]: Group[K] };

type Directive = { keyword: string; value: string };

export function parseGroup(id: string, text: string): Group {
  return new GroupFileParser(id).parse(text);
}

export const SUITE = {
  safeql: "safeql",
  matrix: "matrix/nullability",
} as const;

export function resolveSuite(groupId: string): string {
  return Object.values(SUITE).find((suite) => `${groupId}/`.startsWith(`${suite}/`)) ?? groupId;
}

export function buildCaseAddress(group: Group, entry: Case): string {
  return `${group.id} › when ${entry.when} › then ${entry.then}`;
}

class GroupFileParser {
  private readonly header: Header = { minVersion: null, maxVersion: null, options: null };
  private readonly notes: string[] = [];
  private readonly bodies = new Map<OpenCase, string[]>();
  private readonly cases: OpenCase[] = [];
  private lineNumber = 0;
  private setup: string[] | null = null;
  private block: string[] | null = null;
  private when: string | null = null;
  private readonly id: string;

  constructor(id: string) {
    this.id = id;
  }

  parse(text: string): Group {
    if (!text.endsWith("\n")) {
      this.assert("the file does not end in a newline");
    }

    for (const line of text.slice(0, -1).split("\n")) {
      this.lineNumber++;
      this.parseLine(line);
    }

    this.assertSectionHasCase();

    return {
      id: this.id,
      ...this.header,
      notes: mergeText(this.notes),
      setup: mergeText(this.setup ?? []),
      cases: this.cases.map((entry) => {
        return { ...entry, sql: mergeText(this.bodies.get(entry) ?? []) };
      }),
    };
  }

  private assert(message: string): never {
    throw new Error(`${this.id}.sql:${this.lineNumber}: ${message}`);
  }

  private parseLine(line: string): void {
    if (line.startsWith("--")) {
      this.parseCommentLine(line);
      return;
    }

    this.addSqlLine(line);
  }

  private parseCommentLine(line: string): void {
    const directive = LINE.directive.exec(line)?.groups;

    if (this.block !== null && directive !== undefined && this.block.at(-1) === "") {
      this.block.pop();
    }

    this.block = null;

    if (directive !== undefined) {
      this.handleDirective({ keyword: directive.keyword, value: directive.value });
      return;
    }

    const expected = LINE.expected.exec(line)?.groups;

    if (expected !== undefined) {
      this.addExpected(expected.text, expected.major);
      return;
    }

    const neverNull = LINE.neverNull.exec(line)?.groups;

    if (neverNull !== undefined) {
      this.openEntry().neverNull.push({ column: neverNull.column, reason: neverNull.reason });
      return;
    }

    const unchecked = LINE.unchecked.exec(line)?.groups;

    if (unchecked !== undefined) {
      this.addUnchecked(unchecked.text ?? "", unchecked.major);
      return;
    }

    this.addNote(line);
  }

  private addNote(line: string): void {
    const note = LINE.note.exec(line)?.groups ?? this.assert(`unknown line: ${line}`);

    if (this.setup !== null || this.when !== null) {
      this.assert("a line starting with -- at column 0 ends the SQL; indent comments inside SQL");
    }

    this.notes.push(note.text ?? "");
  }

  private addSqlLine(line: string): void {
    if (this.block !== null) {
      this.block.push(line);
      return;
    }

    if (line === "") {
      return;
    }

    if (this.cases.length > 0) {
      this.assert(`SQL after the expected lines of then ${this.cases.at(-1)?.then}`);
    }

    this.assert("SQL outside a --# setup or --# then block");
  }

  private handleDirective(directive: Directive): void {
    switch (directive.keyword) {
      case "setup":
        this.openSetup();
        return;
      case "when":
        this.openSection(directive.value);
        return;
      case "then":
        this.openCase(directive.value);
        return;
      default:
        this.setHeader(directive);
    }
  }

  private openSetup(): void {
    if (this.setup !== null || this.when !== null) {
      this.assert("--# setup comes once, first");
    }

    this.block = this.setup = [];
  }

  private openSection(when: string): void {
    this.assertSectionHasCase();
    this.assertTitle({ keyword: "when", value: when });

    if (this.cases.some((entry) => entry.when === when)) {
      this.assert(`when ${when} comes twice`);
    }

    this.when = when;
  }

  private openCase(then: string): void {
    const when = this.when ?? this.assert("--# then comes after a --# when");
    this.assertTitle({ keyword: "then", value: then });

    if (this.cases.some((entry) => entry.when === when && entry.then === then)) {
      this.assert(`then ${then} comes twice under when ${when}`);
    }

    const entry: OpenCase = {
      when,
      then,
      sql: "",
      expected: [],
      versionExpected: [],
      unchecked: null,
      versionUnchecked: [],
      neverNull: [],
    };

    this.cases.push(entry);
    this.bodies.set(entry, (this.block = []));
  }

  private assertSectionHasCase(): void {
    if (this.when !== null && this.cases.at(-1)?.when !== this.when) {
      this.assert(`when ${this.when} has no --# then`);
    }
  }

  private assertTitle({ keyword, value }: Directive): void {
    if (value === "" || value !== value.trim()) {
      this.assert(`--# ${keyword} needs a title with no space around it`);
    }
  }

  private setHeader({ keyword, value }: Directive): void {
    if (this.setup !== null || this.when !== null) {
      this.assert(`--# ${keyword} belongs above --# setup and the cases`);
    }

    switch (keyword) {
      case "min_version":
        this.header.minVersion = this.parseNumber(value);
        return;
      case "max_version":
        this.header.maxVersion = this.parseNumber(value);
        return;
      case "options": {
        const parsed = parseObject(parseJson(value));

        if (parsed === undefined) {
          this.assert("--# options holds no JSON object");
        }

        const unknown = Object.keys(parsed).filter((key) => !OPTION_KEYS.includes(key));

        if (unknown.length > 0) {
          this.assert(`--# options holds unknown keys: ${unknown.join(", ")}`);
        }

        this.header.options = parsed;

        return;
      }
      default:
        this.assert(`unknown or repeated directive --# ${keyword}`);
    }
  }

  private parseNumber(value: string): number {
    return /^\d+$/.test(value) ? Number(value) : this.assert(`"${value}" is not a number`);
  }

  private openEntry(): OpenCase {
    return this.cases.at(-1) ?? this.assert("an expected or unchecked line outside a case");
  }

  private addExpected(line: string, major: string | undefined): void {
    const entry = this.openEntry();

    if (major === undefined) {
      entry.expected.push(line);
      return;
    }

    entry.versionExpected.push({ major: Number(major), line });
  }

  private addUnchecked(reason: string, major: string | undefined): void {
    const entry = this.openEntry();

    if (major !== undefined) {
      entry.versionUnchecked.push({
        major: Number(major),
        reason: reason === RUNS ? null : reason,
      });

      return;
    }

    if (entry.unchecked !== null) {
      this.assert(`then ${entry.then} has two unchecked reasons`);
    }

    entry.unchecked = reason;
  }
}

function mergeText(lines: readonly string[]): string {
  return lines.map((line) => `${line}\n`).join("");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
