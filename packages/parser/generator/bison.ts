import { parseCLiteral } from "./headers.ts";

export interface BisonOutput {
  readonly numbers: Readonly<Record<string, number>>;
  readonly tables: Readonly<Record<string, readonly number[]>>;
  readonly symbolNames: readonly string[];
  readonly tokenCodes: ReadonlyMap<string, number>;
  readonly actions: ReadonlyMap<number, string>;
}

const NUMBERS = [
  "YYFINAL",
  "YYLAST",
  "YYNTOKENS",
  "YYNNTS",
  "YYNRULES",
  "YYNSTATES",
  "YYMAXUTOK",
  "YYPACT_NINF",
  "YYTABLE_NINF",
];

const TABLES = [
  "yytranslate",
  "yypact",
  "yydefact",
  "yypgoto",
  "yydefgoto",
  "yytable",
  "yycheck",
  "yyr1",
  "yyr2",
];

export function readBisonOutput(source: string): BisonOutput {
  const numbers = Object.fromEntries(
    NUMBERS.map((name) => {
      const match = new RegExp(`#define ${name}\\s+\\(?(-?\\d+)\\)?`).exec(source);

      if (match === null) {
        throw new Error(`gram.c has no ${name}`);
      }

      const [, value] = match;

      return [name, Number(value)];
    }),
  );

  const tables = Object.fromEntries(
    TABLES.map((name) => {
      const match = new RegExp(`static const \\w+ ${name}\\[\\] =\\s*\\{([^}]*)\\}`).exec(source);

      if (match === null) {
        throw new Error(`gram.c has no ${name}`);
      }

      const [, values] = match;

      return [name, values.split(",").map((value) => Number(value.trim()))];
    }),
  );

  return {
    numbers,
    tables,
    symbolNames: readSymbolNames(source),
    tokenCodes: readTokenCodes(source),
    actions: readActions(source),
  };
}

function readSymbolNames(source: string): string[] {
  const match = /static const char \*const yytname\[\] =\s*\{([\s\S]*?)\n\};/.exec(source);

  if (match === null) {
    throw new Error("gram.c has no yytname");
  }

  const [, names] = match;

  return [...names.matchAll(/"((?:[^"\\]|\\.)*)"|YY_NULLPTR/g)]
    .filter(([entry]) => entry !== "YY_NULLPTR")
    .map(([, name]) => parseCLiteral(`"${name}"`));
}

function readTokenCodes(source: string): Map<string, number> {
  const match = /enum yytokentype\s*\{([\s\S]*?)\};/.exec(source);

  if (match === null) {
    throw new Error("gram.c has no yytokentype");
  }

  const [, body] = match;

  return new Map(
    [...body.matchAll(/(\w+) = (-?\d+)/g)].map(([, name, code]) => [name, Number(code)]),
  );
}

function readActions(source: string): Map<number, string> {
  const start = source.indexOf("  switch (yyn)\n    {\n");
  const end = source.indexOf("      default: break;", start);
  const body = source.slice(start, end);
  const cases = [...body.matchAll(/^ {2}case (\d+): \/\*.*\*\/$/gm)];

  if (start === -1 || end === -1 || cases.length === 0) {
    throw new Error("gram.c has no grammar actions");
  }

  return new Map(
    cases.map((entry, index) => {
      const [header, number] = entry;
      const from = entry.index + header.length;
      const to = index + 1 < cases.length ? cases[index + 1].index : body.length;

      const text = body
        .slice(from, to)
        .replace(/^#line .*$/gm, "")
        .replace(/\s*break;\s*$/, "");

      return [Number(number), text.trim()];
    }),
  );
}
