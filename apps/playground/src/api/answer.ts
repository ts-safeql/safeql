import type { CheckResult, PlaygroundFiles } from "../checker/checker";
import { listLibraryNames } from "../checker/libraries";
import { applyFixes, selectFixes } from "../fixes";
import { createShareLink } from "../share-link";

const QUERY_BUILDER_NOTE =
  "TypeORM's query builder isn't checked here, because that runs your code. Open the link to check it in your browser.";

export interface Problem {
  readonly file: "schema" | "code";
  readonly line: number | null;
  readonly message: string;
  readonly isFixed: boolean;
}

export interface Answer {
  readonly problems: readonly Problem[];
  readonly types: readonly { readonly line: number; readonly type: string }[];
  readonly fixedCode: string | null;
  readonly note: string | null;
  readonly link: string;
}

interface CreateAnswerParams {
  readonly files: PlaygroundFiles;
  readonly result: CheckResult;
  readonly origin: string;
}

export async function createAnswer(params: CreateAnswerParams): Promise<Answer> {
  const { files, result, origin } = params;
  const link = await createShareLink(files, origin);

  if (result.kind === "schema-error") {
    const { message, position } = result;
    const line = position === null ? null : files.schema.slice(0, position).split("\n").length;
    const problem = { file: "schema", line, message, isFixed: false } as const;
    return { problems: [problem], types: [], fixedCode: null, note: null, link };
  }

  const { messages, types } = result;
  const fixes = selectFixes(messages);

  return {
    problems: messages.map(({ line, message, fix }) => {
      return { file: "code", line, message, isFixed: fix !== undefined && fixes.includes(fix) };
    }),
    types: types.filter(({ isAccepted }) => isAccepted).map(({ line, type }) => ({ line, type })),
    fixedCode: fixes.length > 0 ? applyFixes(files.code, fixes) : null,
    note: listLibraryNames(files.code).includes("typeorm") ? QUERY_BUILDER_NOTE : null,
    link,
  };
}

export function formatAnswer({ problems, types, fixedCode, note, link }: Answer): string {
  const count = problems.length === 1 ? "1 problem" : `${problems.length} problems`;

  return [
    problems.length > 0 ? count : "No problems found",
    ...problems.map(formatProblem),
    ...(types.length > 0
      ? ["Correct types", types.map(({ line, type }) => `Line ${line}: ${type}`).join("\n")]
      : []),
    ...(fixedCode === null ? [] : ["Fixed code", fixedCode.trimEnd()]),
    ...(note === null ? [] : [note]),
    `Open in the playground: ${link}`,
  ].join("\n\n");
}

function formatProblem({ file, line, message, isFixed }: Problem): string {
  const place = [file === "schema" && "Schema", line !== null && `line ${line}`]
    .filter(Boolean)
    .join(", ");

  const label = place[0].toUpperCase() + place.slice(1);
  return `${label}${isFixed ? " (fixed below)" : ""}: ${message.trimEnd()}`;
}
