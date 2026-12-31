import { AnnotationDiffer, type Comparison, type Diagnostic, printType } from "@ts-safeql/engine";
import type { QuerySourceMapEntry, TypeCheckReport } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import type { RuleFixer, SourceCode } from "@typescript-eslint/utils/ts-eslint";
import { formatConditions, findNeededConditions, type Conditions } from "../adapters/conditions";
import { EnforceTypeOption, RuleOptions } from "./RuleOptions";

export const messages = {
  typeInferenceFailed: "Type inference failed {{error}}",
  error: "{{error}}",
  invalidQuery: "Invalid Query: {{error}}",
  missingTypeAnnotations: "Query is missing type annotation. Fix with:\n\n  {{fix}}",
  addTypeAnnotation: "Add the query's type",
  incorrectTypeAnnotations: "{{diff}}",
  replaceTypeAnnotation: "Replace the type annotation with the query's type",
  invalidTypeAnnotations: `Query has invalid type annotation (SafeQL does not support it. If you think it should, please open an issue)`,
  pluginError: `{{error}}`,
  pluginSuggestion: "Apply suggested plugin fix",
  typeReferenceSkipped: `Type annotation not checked: {{type}} refers to a type, and this linter gives SafeQL no type information. Write the type inline to check it.`,
};

export type RuleMessage = keyof typeof messages;

export type RuleContext = Readonly<TSESLint.RuleContext<RuleMessage, RuleOptions>>;

interface FailedVersion {
  readonly conditions: Conditions;
  readonly diagnostic: Diagnostic;
  readonly sourcemaps: readonly QuerySourceMapEntry[];
}

interface PositionedDiagnosticError {
  readonly message: string;
  readonly position: number;
  readonly sourcemaps: readonly QuerySourceMapEntry[];
}

interface InvalidQueryFinding {
  readonly kind: "invalid-query";
  readonly node: TSESTree.Expression;
  readonly loc?: TSESTree.SourceLocation;
  readonly message: string;
}

interface BaseErrorParams {
  readonly tag: TSESTree.Node;
  readonly error: { message: string };
  readonly hint?: string;
}

interface InvalidConfigParams {
  readonly tag: TSESTree.Node;
  readonly message: string;
}

interface IncorrectTypeAnnotationsParams {
  readonly typeParameter: TSESTree.TSTypeParameterInstantiation;
  readonly expected: string;
  readonly actual: string | null;
  readonly enforceType: EnforceTypeOption | undefined;
}

type DiagnosticsFinding = {
  kind: "diagnostics";
  tag: TSESTree.Node;
  failures: readonly FailedVersion[];
  accepted: readonly Conditions[];
};

type TypeCheckFinding = {
  kind: "type-check";
  result: TypeCheckReport;
  defaultNode: TSESTree.Node;
  enforceType: EnforceTypeOption | undefined;
};

type ComparisonFinding = {
  kind: "comparison";
  comparison: Comparison;
  tag: TSESTree.Node;
  baseNode: TSESTree.Node;
  typeParameter: TSESTree.TSTypeParameterInstantiation | undefined;
  enforceType: EnforceTypeOption | undefined;
};

export type CheckSqlFinding = Readonly<
  | { kind: "base-error"; tag: TSESTree.Node; error: { message: string }; hint?: string }
  | { kind: "invalid-config"; tag: TSESTree.Node; message: string }
  | InvalidQueryFinding
  | { kind: "type-reference-skipped"; node: TSESTree.Node }
  | DiagnosticsFinding
  | TypeCheckFinding
  | ComparisonFinding
>;

interface FixableReport {
  node: TSESTree.Node;
  loc?: TSESTree.SourceLocation;
  messageId: RuleMessage;
  suggestionId: RuleMessage;
  data: Record<string, unknown>;
  fix: TSESLint.ReportFixFunction | undefined;
  enforceType: EnforceTypeOption | undefined;
}

export class CheckSqlReporter {
  private readonly locator: QueryErrorLocator;

  constructor(private readonly context: RuleContext) {
    this.locator = new QueryErrorLocator(context.sourceCode);
  }

  report(finding: CheckSqlFinding) {
    switch (finding.kind) {
      case "base-error":
        return this.reportBaseError(finding);
      case "invalid-config":
        return this.reportInvalidConfig(finding);
      case "invalid-query":
        return this.reportInvalidQuery(finding);
      case "type-reference-skipped":
        return this.reportTypeReferenceSkipped(finding.node);
      case "diagnostics":
        return this.reportDiagnostics(finding);
      case "type-check":
        return this.reportTypeCheckResult(finding);
      case "comparison":
        return this.reportComparison(finding);
    }
  }

  private reportInvalidQuery(params: InvalidQueryFinding) {
    this.context.report({
      messageId: "invalidQuery",
      node: params.node,
      loc: params.loc ?? params.node.loc,
      data: { error: params.message },
    });
  }

  private reportBaseError(params: BaseErrorParams) {
    const { tag, error, hint = null } = params;
    const data = { error: formatError(error.message, hint) };
    this.context.report({ node: tag, messageId: "error", data });
  }

  private reportInvalidConfig(params: InvalidConfigParams) {
    this.context.report({
      node: params.tag,
      messageId: "invalidQuery",
      loc: this.context.sourceCode.getLocFromIndex(getNodeStartOffset(params.tag)),
      data: { error: params.message },
    });
  }

  private reportTypeReferenceSkipped(node: TSESTree.Node) {
    const type = this.context.sourceCode.getText(node);
    this.context.report({ node, messageId: "typeReferenceSkipped", data: { type } });
  }

  private reportDiagnostics({ tag, failures, accepted }: DiagnosticsFinding) {
    const groups = Object.values(
      Object.groupBy(failures, (failure) => this.getErrorKey(tag, failure)),
    ).filter((group) => group !== undefined);

    for (const group of groups) {
      const [failure] = group;
      const otherFailures = failures.filter((each) => !group.includes(each));

      const conditions = findNeededConditions(
        failure.conditions,
        accepted.length > 0 ? accepted : otherFailures.map((each) => each.conditions),
      );

      this.reportDiagnostic(tag, { ...failure, conditions });
    }
  }

  private getErrorKey(tag: TSESTree.Node, failure: FailedVersion): string {
    const loc = this.findErrorLocation(tag, failure);
    const message = failure.diagnostic.message.replaceAll(/\$\d+/g, "$");
    return JSON.stringify([loc?.start, message]);
  }

  private findErrorLocation(tag: TSESTree.Node, { diagnostic, sourcemaps }: FailedVersion) {
    const { message, position } = diagnostic;

    return position === null
      ? null
      : this.locator.findErrorLocation(tag, { message, position, sourcemaps });
  }

  private reportTypeCheckResult(params: TypeCheckFinding) {
    const { result, enforceType } = params;
    const { fix } = result;

    this.reportFixable({
      node: result.node ?? params.defaultNode,
      messageId: "pluginError",
      suggestionId: "pluginSuggestion",
      data: { error: result.message },
      fix: fix && ((fixer) => fixer.replaceText(fix.node, fix.text)),
      enforceType,
    });
  }

  private skipParentheses(node: TSESTree.Node | TSESTree.Token): TSESTree.Node | TSESTree.Token {
    const next = this.context.sourceCode.getTokenAfter(node);
    return next?.value === ")" ? this.skipParentheses(next) : node;
  }

  private reportComparison(params: ComparisonFinding) {
    const { tag, baseNode, typeParameter, enforceType, comparison } = params;

    switch (comparison.kind) {
      case "equal":
        return;
      case "missing":
        return this.reportFixable({
          node: tag,
          loc: baseNode.loc,
          messageId: "missingTypeAnnotations",
          suggestionId: "addTypeAnnotation",
          data: { fix: printType(comparison.fixText).replaceAll("\n", "\n  ") },
          fix: (fixer: RuleFixer) => {
            return fixer.insertTextAfter(this.skipParentheses(baseNode), `<${comparison.fixText}>`);
          },
          enforceType,
        });
      case "unsupported-annotation": {
        if (typeParameter) {
          const [annotation] = typeParameter.params;
          this.context.report({ node: annotation, messageId: "invalidTypeAnnotations" });
        }

        return;
      }
      case "different": {
        if (typeParameter) {
          this.reportIncorrectTypeAnnotations({
            typeParameter,
            expected: comparison.expectedText,
            actual: comparison.fixText === "" ? null : comparison.fixText,
            enforceType,
          });
        }

        return;
      }
      default:
        return comparison satisfies never;
    }
  }

  private reportDiagnostic(tag: TSESTree.Node, failure: FailedVersion) {
    const { conditions, diagnostic } = failure;
    const { code, hint } = diagnostic;
    const suffix = conditions.length > 0 ? ` (when ${formatConditions(conditions)})` : "";
    const message = diagnostic.message.replace(/^.*/, (line) => `${line}${suffix}`);

    if (code === "internal") {
      return this.reportBaseError({ tag, error: { message } });
    }

    this.context.report({
      node: tag,
      messageId: "invalidQuery",
      loc: this.findErrorLocation(tag, failure) ?? tag.loc,
      data: { error: formatError(message, hint) },
    });
  }

  private reportIncorrectTypeAnnotations(params: IncorrectTypeAnnotationsParams) {
    const { typeParameter, actual } = params;
    const newValue = actual === null ? "" : `<${actual}>`;
    const [annotation] = typeParameter.params;
    const diff = new AnnotationDiffer().render({ annotation: params.expected, query: actual });

    this.reportFixable({
      node: annotation,
      messageId: "incorrectTypeAnnotations",
      suggestionId: "replaceTypeAnnotation",
      data: { diff },
      fix: (fixer) => fixer.replaceText(typeParameter, newValue),
      enforceType: params.enforceType,
    });
  }

  private reportFixable(params: FixableReport) {
    const { suggestionId, fix, enforceType, ...report } = params;

    if (fix !== undefined && enforceType === "suggest") {
      const suggest = [{ messageId: suggestionId, data: report.data, fix }];
      return this.context.report({ ...report, suggest });
    }

    this.context.report({ ...report, fix });
  }
}

function formatError(message: string, hint: string | null): string {
  return [message, hint && `Hint: ${hint}`].filter(Boolean).join("\n");
}

function getNodeStartOffset(node: TSESTree.Node) {
  const [start] = "quasi" in node ? node.quasi.range : node.range;
  return start;
}

const ERROR_TOKEN_PATTERNS: RegExp[] = [
  /syntax error at or near "([^"]+)"/,
  /column "?([^\s"]+)"? of relation "[^"]+" does not exist/,
  /column "?([^\s"]+)"? does not exist/,
  /relation "([^"]+)" does not exist/,
  /type "([^"]+)" does not exist/,
  /missing FROM-clause entry for table "([^"]+)"/,
  /function ([\w.]+)\(/,
];

interface IsInsideWordParams {
  readonly text: string;
  readonly word: string;
  readonly index: number;
}

const STRING_ESCAPE = /\\(?:x..|u\{[^}]*\}|u....|.)/gs;

/** Returns whether the match is only a part of a longer word. An escape, such as `\n`, is not a part of the word after it. */
function isInsideWord({ text, word, index }: IsInsideWordParams): boolean {
  const before = text.slice(0, index).replaceAll(STRING_ESCAPE, " ");
  const after = text.slice(index + word.length);
  return (/^\w/.test(word) && /\w$/.test(before)) || (/\w$/.test(word) && /^\w/.test(after));
}

interface FindNearestMatchIndexParams {
  readonly text: string;
  readonly searchText: string;
  readonly position: number;
}

interface GetSourceLocationParams {
  readonly tag: TSESTree.Node;
  readonly range: [number, number];
  readonly extendToWord: boolean;
}

/** Returns `execute` for `db.selectFrom("person").execute()`, and nothing for a call that isn't in a chain. */
function findLastMethod(node: TSESTree.Node): TSESTree.Node | undefined {
  return node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    node.callee.object.type === "CallExpression"
    ? node.callee.property
    : undefined;
}

class QueryErrorLocator {
  constructor(private readonly sourceCode: Readonly<SourceCode>) {}

  findErrorLocation(tag: TSESTree.Node, error: PositionedDiagnosticError) {
    const { sourcemaps, position } = error;
    const index = position - 1;

    const matchingSourceMap = sourcemaps.find(
      (sourceMap) => index >= sourceMap.generated.start && index < sourceMap.generated.end,
    );

    const [sourceStart, sourceEnd]: [number, number] = matchingSourceMap
      ? [
          matchingSourceMap.original.start,
          matchingSourceMap.original.start + matchingSourceMap.original.text.length,
        ]
      : this.getSourceRange(position, sourcemaps);

    const errorToken = this.extractErrorToken(error.message);

    if (errorToken !== undefined) {
      const [, tagEnd] = tag.range;
      const templateText = this.sourceCode.text.slice(getNodeStartOffset(tag), tagEnd);

      const [fragmentStart, fragmentEnd] = matchingSourceMap
        ? [
            matchingSourceMap.original.start,
            matchingSourceMap.original.start + matchingSourceMap.original.text.length,
          ]
        : [0, templateText.length];

      const tokenIndex = this.findNearestMatchIndex({
        text: templateText.slice(fragmentStart, fragmentEnd),
        searchText: errorToken,
        position: sourceStart - fragmentStart,
      });

      if (tokenIndex !== undefined) {
        const start = fragmentStart + tokenIndex;

        return this.getSourceLocation({
          tag,
          range: [start, start + errorToken.length],
          extendToWord: false,
        });
      }
    }

    const isWholeTag =
      matchingSourceMap?.original.text.length === this.sourceCode.getText(tag).length;

    return (
      (isWholeTag && findLastMethod(tag)?.loc) ||
      this.getSourceLocation({
        tag,
        range: [sourceStart, sourceEnd],
        extendToWord: matchingSourceMap === undefined,
      })
    );
  }

  private extractErrorToken(message: string): string | undefined {
    for (const pattern of ERROR_TOKEN_PATTERNS) {
      const [, token] = message.match(pattern) ?? [];

      if (token !== undefined) {
        return token;
      }
    }

    return undefined;
  }

  private getSourceRange(
    position: number,
    sourceMaps: readonly QuerySourceMapEntry[],
  ): [number, number] {
    const before = sourceMaps.findLast(({ generated }) => position > generated.end);

    const start =
      before === undefined
        ? position
        : before.original.start +
          before.original.text.length +
          (position - 1 - before.generated.end);

    return [start, start + 1];
  }

  private findNearestMatchIndex({ text, searchText, position }: FindNearestMatchIndexParams) {
    let closestIndex: number | undefined;

    for (
      let currentIndex = text.indexOf(searchText);
      currentIndex !== -1;
      currentIndex = text.indexOf(searchText, currentIndex + 1)
    ) {
      if (isInsideWord({ text, word: searchText, index: currentIndex })) {
        continue;
      }

      if (
        closestIndex === undefined ||
        Math.abs(currentIndex - position) < Math.abs(closestIndex - position)
      ) {
        closestIndex = currentIndex;
      }
    }

    return closestIndex;
  }

  private getSourceLocation({
    tag,
    range,
    extendToWord,
  }: GetSourceLocationParams): TSESTree.SourceLocation {
    const tagStart = getNodeStartOffset(tag);
    const [rangeStart, rangeEnd] = range;
    const start = this.sourceCode.getLocFromIndex(tagStart + rangeStart);
    const end = this.sourceCode.getLocFromIndex(tagStart + rangeEnd);

    if (!extendToWord) {
      return { start, end };
    }

    const lineTail = this.sourceCode.getLines()[start.line - 1].substring(start.column);
    const wordLength = (lineTail.match(/^[\w.{}'$"]+/)?.at(0)?.length ?? 1) - 1;

    return {
      start,
      end: {
        line: end.line,
        column: end.column + wordLength,
      },
    };
  }
}
