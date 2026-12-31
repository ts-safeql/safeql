import { Linter } from "eslint/universal";
import ts from "typescript";
import {
  createCheckSqlRule,
  type CheckSqlPlatform,
} from "../../../../packages/eslint-plugin/src/rules/check-sql.rule";
import type {
  WorkerRequest,
  WorkerResponse,
} from "../../../../packages/eslint-plugin/src/workers/check-sql.messages";
import { setEditorFile } from "../platform/editor-files";
import { buildConnection, loadLibraries } from "./libraries";
import { listMissingNames } from "./missing-names";
import { createProgramParser } from "./program-parser";
import { TypeScriptProgramBuilder } from "./typescript-program";

const QUERY_FILE = "/query.ts";
const DATABASE_URL = "postgres://playground";

export const SQL_TAG = `
  declare function sql<T = unknown>(text: TemplateStringsArray, ...values: unknown[]): Promise<T[]>;
`;

export interface SafeQLLinterOptions {
  readonly canRunCode: boolean;
  readonly maxQueries?: number;
  readonly answerRequests: (
    requests: readonly WorkerRequest[],
  ) => Promise<readonly WorkerResponse[]>;
}

export interface QueryType {
  readonly line: number;
  readonly type: string;
  /** Whether the code has this type, or one that is as good. */
  readonly isAccepted: boolean;
}

export interface LintResult {
  readonly messages: readonly Linter.LintMessage[];
  readonly types: readonly QueryType[];
}

interface SqlCall {
  readonly line: number;
  readonly end: number;
  readonly annotationEnd: number;
}

type CheckQueries = CheckSqlPlatform["checkQueries"];

/**
 * Runs SafeQL's ESLint rule. ESLint can't wait for a promise, so the rule runs twice: the first
 * run only collects what to ask the database, and the second one reads the answers.
 */
export class SafeQLLinter {
  private readonly programs = new TypeScriptProgramBuilder(new Map([["/globals.d.ts", SQL_TAG]]));
  private readonly linter = new Linter({ cwd: "/" });

  constructor(private readonly options: SafeQLLinterOptions) {}

  async lint(code: string): Promise<LintResult> {
    this.programs.addPackageFiles(await loadLibraries(code));
    setEditorFile(QUERY_FILE, code);
    const program = this.programs.build(new Map([[QUERY_FILE, code]]));
    const asked: WorkerRequest[] = [];

    const firstMessages = this.verify(code, program, (requests) => {
      asked.push(...requests);
      return requests.map(createEmptyResponse);
    });

    if (firstMessages.some(({ fatal }) => fatal)) {
      return { messages: firstMessages, types: [] };
    }

    const { maxQueries } = this.options;
    const queries = asked.reduce((total, { units }) => total + units.length, 0);

    if (maxQueries !== undefined && queries > maxQueries) {
      throw new Error(
        `The playground checks up to ${maxQueries} queries at once, and this has ${queries}.`,
      );
    }

    const answers = await this.options.answerRequests(asked);
    const messages = this.verify(code, program, () => answers);
    const calls = listSqlCalls(program.getSourceFile(QUERY_FILE)!);

    const types = calls.flatMap(({ line, ...call }) => {
      const type = this.findType({ code, call: { line, ...call }, messages, answers });
      const isAccepted = !messages.some(({ fix }) => fix && isInAnnotation(fix.range[0], call));
      return type ? [{ line, type, isAccepted }] : [];
    });

    const missingNames = listMissingNames(program, QUERY_FILE);
    return { messages: [...missingNames, ...messages].toSorted(comparePlaces), types };
  }

  /** Reads the type that SafeQL writes. For an annotation it accepts, that is the type it writes when there is none. */
  private findType(params: FindTypeParams): string | undefined {
    const { code, call, messages, answers } = params;
    const fix = messages.find((message) => message.fix?.range[0] === call.end)?.fix;

    if (fix || call.annotationEnd === call.end) {
      return fix?.text.slice(1, -1);
    }

    const annotation = code.slice(call.end, call.annotationEnd);
    const blank = annotation.replaceAll(/\S/g, " ");
    const bare = code.slice(0, call.end) + blank + code.slice(call.annotationEnd);
    const program = this.programs.build(new Map([[QUERY_FILE, bare]]));

    return this.findType({
      code: bare,
      call: { ...call, annotationEnd: call.end },
      messages: this.verify(bare, program, () => answers),
      answers,
    });
  }

  private verify(code: string, program: ts.Program, checkQueries: CheckQueries) {
    const rule = createCheckSqlRule({ checkQueries, findProjectDir: () => "/" });
    const connections = buildConnection(code, DATABASE_URL, this.options);

    const config = {
      files: ["**/*.ts"],
      languageOptions: { parser: createProgramParser(program) },
      plugins: { "@ts-safeql": { rules: { "check-sql": rule } } },
      rules: { "@ts-safeql/check-sql": ["error", { connections }] },
    } as unknown as Linter.Config;

    return this.linter.verify(code, config, { filename: QUERY_FILE, allowInlineConfig: false });
  }
}

function isInAnnotation(offset: number, { end, annotationEnd }: Omit<SqlCall, "line">): boolean {
  return offset >= end && offset <= annotationEnd;
}

function comparePlaces(left: Linter.LintMessage, right: Linter.LintMessage): number {
  return left.line - right.line || left.column - right.column;
}

interface FindTypeParams {
  readonly code: string;
  readonly call: SqlCall;
  readonly messages: readonly Linter.LintMessage[];
  readonly answers: readonly WorkerResponse[];
}

function createEmptyResponse({ units }: WorkerRequest): WorkerResponse {
  const outcomes = units.map(() => ({ kind: "diagnostics", diagnostics: [] }) as const);
  return { version: 2, kind: "outcomes", outcomes };
}

function listSqlCalls(sourceFile: ts.SourceFile): SqlCall[] {
  const calls: SqlCall[] = [];

  const visit = (node: ts.Node) => {
    const callee = findSqlCallee(node);

    if (callee) {
      const end = callee.getEnd();
      const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
      const { typeArguments } = callee.parent as ts.CallExpression | ts.TaggedTemplateExpression;
      calls.push({
        line: line + 1,
        end,
        annotationEnd: typeArguments ? typeArguments.end + 1 : end,
      });
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return calls;
}

/** Finds the `sql` of a tagged template, or the `query` of TypeORM's `dataSource.query(...)`. */
function findSqlCallee(node: ts.Node): ts.Expression | undefined {
  if (ts.isTaggedTemplateExpression(node)) {
    return /(?:^|\.)sql$/.test(node.tag.getText()) ? node.tag : undefined;
  }

  return ts.isCallExpression(node) && /\.query$/.test(node.expression.getText())
    ? node.expression
    : undefined;
}
