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

interface TemplateContext {
  readonly start: number;
  readonly isNested: boolean;
  readonly usedAt: TSESTree.Range | null;
  readonly openVariables: readonly TSESTree.Expression[];
}

interface InterpolatedExpression {
  readonly node: TSESTree.Expression;
  readonly range: TSESTree.Range;
  readonly template: TemplateContext;
}

interface AddTemplateOptions {
  readonly template: TSESTree.TemplateLiteral;
  readonly context: TemplateContext;
}

interface TemplateText {
  readonly element: TSESTree.TemplateElement;
  readonly template: TemplateContext;
}

interface ResolvedExpression {
  readonly fragment: ExpressionSql | undefined;
  readonly expression: InterpolatedExpression;
}

export class TemplateQueryBuilder {
  private readonly checked = new QueryDraft("checked");
  private readonly sent = new QueryDraft("sent");
  private readonly drafts = [this.checked, this.sent];

  constructor(
    private readonly quasi: TSESTree.TemplateLiteral,
    private readonly context: SourceContext,
  ) {}

  build(): SourceQuery {
    const stopped = this.addTemplate({
      template: this.quasi,
      context: { start: 0, isNested: false, usedAt: null, openVariables: [] },
    });

    if (stopped !== null) {
      return stopped;
    }

    const checked = this.checked.build();
    const sent = this.sent.build();
    const isSame = this.context.sendsTypes || sent.sql === checked.sql;
    return { kind: "query", ...checked, sent: isSame ? undefined : sent };
  }

  private addTemplate({
    template: { quasis, expressions },
    context,
  }: AddTemplateOptions): StoppedQuery | null {
    const [head, ...rest] = quasis;
    const template = { ...context, start: this.checked.sql.length };
    this.addText({ element: head, template });

    for (const [index, element] of rest.entries()) {
      const range = getInterpolationRange(quasis[index], element);
      const stopped = this.addExpression({ node: expressions[index], range, template });

      if (stopped !== null) {
        return stopped;
      }

      this.addText({ element, template });
    }

    return null;
  }

  private addText({ element, template }: TemplateText) {
    const { raw, cooked } = element.value;
    const text = template.isNested ? (cooked ?? raw) : raw;

    if (template.usedAt === null && text === raw) {
      return this.drafts.forEach((draft) => draft.addSource(text));
    }

    const [start, end] = element.range;
    const original = this.getOriginal([start + 1, end - (element.tail ? 1 : 2)], template);
    this.drafts.forEach((draft) => draft.addFragment({ original, sql: text, parameters: [] }));
  }

  private addExpression(expression: InterpolatedExpression): StoppedQuery | null {
    const fragment = this.resolvePluginFragment(expression);

    if (fragment === false) {
      return { kind: "skip" };
    }

    return fragment?.template === undefined
      ? this.addFragment({ expression, fragment })
      : this.addNestedTemplate(fragment.template, expression);
  }

  private addNestedTemplate(
    template: TSESTree.TemplateLiteral,
    expression: InterpolatedExpression,
  ): StoppedQuery | null {
    const { template: context, range } = expression;

    if (!isWithin(template, expression.node)) {
      return context.openVariables.includes(template)
        ? this.addFragment({ expression, fragment: undefined })
        : this.addTemplate({ template, context: toVariableContext(expression, template) });
    }

    const [start, end] = range;
    const [templateStart, templateEnd] = template.range;
    this.addSkipped([start, templateStart + 1], context);
    const stopped = this.addTemplate({ template, context: { ...context, isNested: true } });
    this.addSkipped([templateEnd - 1, end], context);
    return stopped;
  }

  private addSkipped(range: TSESTree.Range, template: TemplateContext) {
    const original = this.getOriginal(range, template);
    this.drafts.forEach((draft) => draft.addFragment({ original, sql: "", parameters: [] }));
  }

  private addFragment({ expression, fragment }: ResolvedExpression): StoppedQuery | null {
    const { node, range, template } = expression;

    const { sql, values, ...options }: ExpressionSql = fragment ?? {
      sql: "$N",
      values: [node],
      plainValues: template.isNested ? [] : [node],
    };

    const parameters: Parameter[] = [];
    const written = template.usedAt === null ? ast.estree.listDescendants(node) : [];

    for (const value of values) {
      const parameter = this.resolveParameter(value, options);

      if ("error" in parameter) {
        return { kind: "invalid", message: parameter.error, node };
      }

      parameters.push(written.includes(value) ? parameter : toCheckedLater(parameter));
    }

    const original = this.getOriginal(range, template);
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

  private getOriginal(range: TSESTree.Range, { usedAt }: TemplateContext): Original {
    const [start, end] = usedAt ?? range;
    const [queryStart] = this.quasi.range;
    const text = this.context.sourceCode.text.slice(start, end);
    return { start: start - queryStart, end: end - queryStart, text };
  }

  private resolvePluginFragment({
    node,
    template,
  }: InterpolatedExpression): ExpressionSql | false | undefined {
    const { facts, plugins } = this.context;

    if (facts === null || plugins.length === 0) {
      return undefined;
    }

    const precedingSQL = this.checked.sql.slice(template.start);
    const context = facts.contexts.buildExpressionContext(node, precedingSQL);

    for (const plugin of plugins) {
      const fragment = plugin.onExpression?.({ node, context });

      if (fragment !== undefined) {
        return typeof fragment === "string" ? { sql: fragment, values: [] } : fragment;
      }
    }

    return undefined;
  }
}

function toVariableContext(
  { range, template }: InterpolatedExpression,
  initializer: TSESTree.Expression,
): TemplateContext {
  return {
    ...template,
    isNested: true,
    usedAt: template.usedAt ?? range,
    openVariables: [...template.openVariables, initializer],
  };
}

function isWithin(inner: TSESTree.Node, outer: TSESTree.Node): boolean {
  const [start, end] = inner.range;
  const [outerStart, outerEnd] = outer.range;
  return start >= outerStart && end <= outerEnd;
}

function getInterpolationRange(
  before: TSESTree.TemplateElement,
  after: TSESTree.TemplateElement,
): TSESTree.Range {
  const [, start] = before.range;
  const [end] = after.range;
  return [start - 2, end + 1];
}

function toCheckedLater(parameter: Parameter): Parameter {
  return parameter.nullable === "yes" ? { ...parameter, nullable: "unknown" } : parameter;
}
