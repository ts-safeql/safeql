import { Linter } from "eslint/universal";
import ts from "typescript";
import {
  createCheckSqlRule,
  type CheckSqlPlatform,
} from "../../../../packages/eslint-plugin/src/rules/check-sql.rule";
import type { RuleOptions } from "../../../../packages/eslint-plugin/src/rules/RuleOptions";
import type {
  WorkerRequest,
  WorkerResponse,
} from "../../../../packages/eslint-plugin/src/workers/check-sql.messages";
import { createProgramParser } from "./program-parser";
import { TypeScriptProgramBuilder } from "./typescript-program";

const QUERY_FILE = "/query.ts";
const MAX_RESTRICTED_QUERIES = 100;

/** The connection is only a name here. The answers come from the database in the page. */
export const RULE_OPTIONS = {
  connections: { databaseUrl: "postgres://playground", targets: [{ tag: "sql" }] },
} satisfies RuleOptions[0];

export const SQL_TAG = `
  declare function sql<T = unknown>(text: TemplateStringsArray, ...values: unknown[]): Promise<T[]>;
`;

export type AnswerRequests = (
  requests: readonly WorkerRequest[],
) => Promise<readonly WorkerResponse[]>;

export interface QueryType {
  readonly line: number;
  readonly type: string;
}

export interface LintResult {
  readonly messages: readonly Linter.LintMessage[];
  readonly types: readonly QueryType[];
}

export interface SafeQLLinterOptions {
  readonly isRestricted: boolean;
  readonly answerRequests: AnswerRequests;
}

type CheckQueries = CheckSqlPlatform["checkQueries"];

interface VerifyOptions {
  readonly allowInlineConfig?: boolean;
  readonly unannotated?: readonly ts.TaggedTemplateExpression[];
}

export class SafeQLLinter {
  private readonly programs = new TypeScriptProgramBuilder(new Map([["/globals.d.ts", SQL_TAG]]));
  private readonly linter = new Linter({ cwd: "/" });

  constructor(private readonly options: SafeQLLinterOptions) {}

  async lint(code: string): Promise<LintResult> {
    const program = this.programs.build(new Map([[QUERY_FILE, code]]));
    const tags = listSqlTags(program.getSourceFile(QUERY_FILE)!);
    const messages = await this.runRule(code, program, {
      allowInlineConfig: !this.options.isRestricted,
    });
    const withoutAnnotations = await this.runRule(code, program, { unannotated: tags });

    const types = tags.flatMap((tag) => {
      const { line } = ts.getLineAndCharacterOfPosition(tag.getSourceFile(), tag.getStart());
      const end = tag.tag.getEnd();
      const fix = withoutAnnotations.find((message) => message.fix?.range[0] === end)?.fix;
      return fix ? [{ line: line + 1, type: fix.text.slice(1, -1) }] : [];
    });

    return { messages, types };
  }

  /** ESLint can't wait for a promise, so the first pass only collects what to ask the database. */
  private async runRule(code: string, program: ts.Program, options: VerifyOptions) {
    const asked: WorkerRequest[] = [];

    this.verify(code, program, options, (requests) => {
      asked.push(...requests);
      return requests.map(createEmptyResponse);
    });

    if (this.options.isRestricted) {
      assertQueryLimit(asked);
    }

    const answers = await this.options.answerRequests(asked);
    return this.verify(code, program, options, () => answers);
  }

  private verify(
    code: string,
    program: ts.Program,
    { allowInlineConfig = false, unannotated = [] }: VerifyOptions,
    checkQueries: CheckQueries,
  ) {
    const { meta, ...rule } = createCheckSqlRule({ checkQueries, findProjectDir: () => "/" });
    const schema = this.options.isRestricted ? false : meta.schema;

    const config = {
      files: ["**/*.ts"],
      languageOptions: { parser: createProgramParser(program, unannotated) },
      plugins: { "@ts-safeql": { rules: { "check-sql": { ...rule, meta: { ...meta, schema } } } } },
      rules: { "@ts-safeql/check-sql": ["error", RULE_OPTIONS] },
    } as unknown as Linter.Config;

    return this.linter.verify(code, config, { filename: QUERY_FILE, allowInlineConfig });
  }
}

function assertQueryLimit(requests: readonly WorkerRequest[]): void {
  const queries = requests.reduce((total, { units }) => total + units.length, 0);

  if (queries > MAX_RESTRICTED_QUERIES) {
    throw new Error(
      `The playground checks up to ${MAX_RESTRICTED_QUERIES} queries at once, and this has ${queries}.`,
    );
  }
}

function createEmptyResponse({ units }: WorkerRequest): WorkerResponse {
  const outcomes = units.map(() => ({ kind: "diagnostics", diagnostics: [] }) as const);
  return { version: 2, kind: "outcomes", outcomes };
}

function listSqlTags(sourceFile: ts.SourceFile): ts.TaggedTemplateExpression[] {
  const tags: ts.TaggedTemplateExpression[] = [];

  const visit = (node: ts.Node) => {
    if (ts.isTaggedTemplateExpression(node) && node.tag.getText() === "sql") {
      tags.push(node);
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return tags;
}
