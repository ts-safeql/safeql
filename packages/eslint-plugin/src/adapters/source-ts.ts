import type { QueryUnit } from "@ts-safeql/engine";
import { ast, type ExpressionSql, type SafeQLPlugin } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { QueryDraft, UNTYPED_PARAMETER, type Original } from "./query-draft";
import type { Parameter, TsTypeFactsResolver } from "./typefacts-ts";

interface SourceContext {
  readonly facts: TsTypeFactsResolver | null;
  readonly sourceCode: Readonly<TSESLint.SourceCode>;
  readonly plugins: readonly SafeQLPlugin[];
  readonly sendsTypes: boolean;
}

export type SourceQuery =
  | {
      kind: "query";
      sql: QueryUnit["sql"];
      params: QueryUnit["params"];
      sourcemaps: QueryUnit["sourcemaps"];
      sent: QueryUnit["sent"];
    }
  | { kind: "skip" }
  | { kind: "invalid"; message: string; node: TSESTree.Expression };

type StoppedQuery = Exclude<SourceQuery, { kind: "query" }>;

export class TemplateQueryBuilder {
  private readonly checked = new QueryDraft("checked");
  private readonly sent = new QueryDraft("sent");
  private readonly drafts = [this.checked, this.sent];

  constructor(
    private readonly quasi: TSESTree.TemplateLiteral,
    private readonly context: SourceContext,
  ) {}

  build(): SourceQuery {
    for (const [position, element] of this.quasi.quasis.entries()) {
      this.drafts.forEach((draft) => draft.addSource(element.value.raw));

      if (element.tail) {
        break;
      }

      const stopped = this.addExpression(this.quasi.expressions[position]);

      if (stopped !== null) {
        return stopped;
      }
    }

    const checked = this.checked.build();
    const sent = this.sent.build();
    const isSame = this.context.sendsTypes || sent.sql === checked.sql;
    return { kind: "query", ...checked, sent: isSame ? undefined : sent };
  }

  private addExpression(expression: TSESTree.Expression): StoppedQuery | null {
    const original = this.getOriginal(expression);
    const fragment = this.resolvePluginFragment(expression);

    if (fragment === false) {
      return { kind: "skip" };
    }

    const { sql, values, ...options }: ExpressionSql = fragment ?? {
      sql: "$N",
      values: [expression],
      plainValues: [expression],
    };

    const parameters: Parameter[] = [];
    const written = ast.estree.listDescendants(expression);

    for (const value of values) {
      const parameter = this.resolveParameter(value, options);

      if ("error" in parameter) {
        return { kind: "invalid", message: parameter.error, node: expression };
      }

      parameters.push(written.includes(value) ? parameter : allowLaterNullCheck(parameter));
    }

    this.drafts.forEach((draft) => draft.addFragment({ original, sql, parameters }));
    return null;
  }

  private resolveParameter(
    value: TSESTree.Expression,
    { plainValues = [], canReplaceValues = false }: Partial<ExpressionSql>,
  ) {
    const { facts } = this.context;

    if (facts === null) {
      return UNTYPED_PARAMETER;
    }

    const ref = facts.createRef(value);

    if (plainValues.includes(value)) {
      return facts.resolveParameter(ref);
    }

    const known = canReplaceValues ? facts.resolveReplaceableFacts(ref) : facts.resolveFacts(ref);
    return { strategy: null, ...known };
  }

  private getOriginal(expression: TSESTree.Expression): Original {
    const [quasiStart] = this.quasi.range;
    const [from, to] = expression.range;

    return {
      start: from - quasiStart - 2,
      end: to - quasiStart + 1,
      text: this.context.sourceCode.text.slice(from - 2, to + 1),
    };
  }

  private resolvePluginFragment(
    expression: TSESTree.Expression,
  ): ExpressionSql | false | undefined {
    const { facts, plugins } = this.context;

    if (facts === null || plugins.length === 0) {
      return undefined;
    }

    const expressionContext = facts.contexts.buildExpressionContext(expression, this.checked.sql);

    for (const plugin of plugins) {
      const fragment = plugin.onExpression?.({ node: expression, context: expressionContext });

      if (fragment !== undefined) {
        return typeof fragment === "string" ? { sql: fragment, values: [] } : fragment;
      }
    }

    return undefined;
  }
}

function allowLaterNullCheck(parameter: Parameter): Parameter {
  return parameter.nullable === "yes" ? { ...parameter, nullable: "unknown" } : parameter;
}
