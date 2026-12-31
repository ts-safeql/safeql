import type { CheckResult, PlaygroundFiles } from "../checker/checker";
import type { QueryType } from "../checker/linter";
import { createShareLink } from "../share-link";

export interface Problem {
  readonly file: keyof PlaygroundFiles;
  readonly line: number | null;
  readonly message: string;
  readonly isFixed: boolean;
}

export interface Answer {
  readonly problems: readonly Problem[];
  readonly types: readonly QueryType[];
  readonly fixedCode: string | null;
  readonly link: string;
}

export function createAnswer(files: PlaygroundFiles, result: CheckResult, page: string): Answer {
  const link = createShareLink(files, page);

  if (result.kind === "schema-error") {
    const { message, position } = result;
    const line = position === null ? null : files.schema.slice(0, position).split("\n").length;
    const problem = { file: "schema", line, message, isFixed: false } as const;
    return { problems: [problem], types: [], fixedCode: null, link };
  }

  const { messages, types } = result;
  const fixes = messages.flatMap(({ fix }) => fix ?? []);

  const fixedCode = fixes.reduceRight((code, { range: [from, to], text }) => {
    return code.slice(0, from) + text + code.slice(to);
  }, files.code);

  return {
    problems: messages.map(({ line, message, fix }) => {
      return { file: "code", line, message, isFixed: fix !== undefined };
    }),
    types,
    fixedCode: fixes.length > 0 ? fixedCode : null,
    link,
  };
}

export function formatAnswer({ problems, types, fixedCode, link }: Answer): string {
  const count = problems.length === 1 ? "1 problem" : `${problems.length} problems`;
  const typeLines = types.map(({ line, type }) => `Line ${line}: ${type}`);

  return [
    problems.length > 0 ? count : "No problems found",
    ...problems.map(formatProblem),
    ...(types.length > 0 ? ["Types from PostgreSQL", typeLines.join("\n")] : []),
    ...(fixedCode === null ? [] : ["Fixed code", fixedCode.trimEnd()]),
    `Open in the playground: ${link}`,
  ].join("\n\n");
}

function formatProblem({ file, line, message, isFixed }: Problem): string {
  const schemaLabel = line === null ? "Schema" : `Schema, line ${line}`;
  const label = file === "schema" ? schemaLabel : `Line ${line}`;
  return `${label}${isFixed ? " (fixed below)" : ""}: ${message.trimEnd()}`;
}
