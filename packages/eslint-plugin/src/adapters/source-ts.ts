import { ast, type ExpressionSql, type SafeQLPlugin } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { ConditionReader, type Choice, type ConditionOutcome } from "./conditions";
import type { Parameter, TsTypeFactsResolver } from "./typefacts-ts";
import { UNTYPED_PARAMETER, VersionDraft, type Original, type QueryVersion } from "./query-draft";

interface SourceContext {
  readonly facts: TsTypeFactsResolver | null;
  readonly sourceCode: Readonly<TSESLint.SourceCode>;
  readonly plugins: readonly SafeQLPlugin[];
  readonly sendsTypes: boolean;
}

export type SourceQuery =
  | { kind: "query"; versions: readonly QueryVersion[] }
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
  readonly isPresent: boolean;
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

interface NestedTemplate {
  readonly template: TSESTree.TemplateLiteral;
  readonly expression: InterpolatedExpression;
}

interface FragmentChoice {
  readonly choice: Choice;
  readonly expression: InterpolatedExpression;
}

interface ChosenBranch {
  readonly choice: Choice;
  readonly expression: InterpolatedExpression;
  readonly outcome: ConditionOutcome;
}

interface ResolvedExpression {
  readonly fragment: ExpressionSql | undefined;
  readonly expression: InterpolatedExpression;
}

export class TemplateQueryBuilder {
  private readonly conditions: ConditionReader | null;
  private stopped: StoppedQuery | null = null;

  constructor(
    private readonly quasi: TSESTree.TemplateLiteral,
    private readonly context: SourceContext,
  ) {
    const checksChoices = context.plugins.some((plugin) => plugin.checksChoices);
    this.conditions = checksChoices && context.facts ? new ConditionReader(context.facts) : null;
  }

  build(): SourceQuery {
    const drafts = this.addTemplate(new VersionDraft([]), {
      template: this.quasi,
      context: { start: 0, isNested: false, usedAt: null, openVariables: [] },
    });

    if (this.stopped !== null) {
      return this.stopped;
    }

    return {
      kind: "query",
      versions: drafts.map((draft) => draft.build(this.context.sendsTypes)),
    };
  }

  private addTemplate(
    draft: VersionDraft,
    { template: { quasis, expressions }, ...options }: AddTemplateOptions,
  ): readonly VersionDraft[] {
    const [head, ...rest] = quasis;
    const template = { ...options.context, start: draft.sql.length };
    this.addText(draft, { element: head, template });
    let drafts: readonly VersionDraft[] = [draft];

    for (const [index, element] of rest.entries()) {
      const range = getInterpolationRange(quasis[index], element);
      const expression = { node: expressions[index], range, isPresent: false, template };
      drafts = drafts.flatMap((each) => this.addExpression(each, expression));
      drafts.forEach((each) => this.addText(each, { element, template }));

      if (drafts.length > MAX_VERSIONS) {
        return this.stop({ kind: "skip" });
      }
    }

    return drafts;
  }

  private addText(draft: VersionDraft, { element, template }: TemplateText) {
    const { raw, cooked } = element.value;
    const text = template.isNested ? (cooked ?? raw) : raw;

    if (template.usedAt === null && text === raw) {
      return draft.addSource(text);
    }

    const [start, end] = element.range;
    const original = this.getOriginal([start + 1, end - (element.tail ? 1 : 2)], template);
    draft.addFragment({ original, sql: text, parameters: [] });
  }

  private addExpression(
    draft: VersionDraft,
    expression: InterpolatedExpression,
  ): readonly VersionDraft[] {
    if (this.stopped !== null) {
      return [];
    }

    const fragment = this.resolvePluginFragment(draft, expression);

    if (fragment) {
      return fragment.template === undefined
        ? this.addFragment(draft, { expression, fragment })
        : this.addNestedTemplate(draft, { expression, template: fragment.template });
    }

    const choice = this.findFragmentChoice(draft, expression);

    if (choice !== null) {
      return this.addChoice(draft, { choice, expression });
    }

    return fragment === false
      ? this.stop({ kind: "skip" })
      : this.addFragment(draft, { expression, fragment });
  }

  private addNestedTemplate(
    draft: VersionDraft,
    { template, expression }: NestedTemplate,
  ): readonly VersionDraft[] {
    const { template: context, range } = expression;

    if (!isWithin(template, expression.node)) {
      return context.openVariables.includes(template)
        ? this.addFragment(draft, { expression, fragment: undefined })
        : this.addTemplate(draft, { template, context: toVariableContext(expression, template) });
    }

    const [start, end] = range;
    const [templateStart, templateEnd] = template.range;
    draft.addSkipped(this.getOriginal([start, templateStart + 1], context));
    const drafts = this.addTemplate(draft, { template, context: { ...context, isNested: true } });
    drafts.forEach((each) => each.addSkipped(this.getOriginal([templateEnd - 1, end], context)));
    return drafts;
  }

  private findFragmentChoice(
    draft: VersionDraft,
    expression: InterpolatedExpression,
  ): Choice | null {
    const choice = this.conditions?.readChoice(expression.node) ?? null;

    if (choice === null) {
      return null;
    }

    const branches = [choice.whenTrue, choice.whenFalse].map((node) => ({ ...expression, node }));
    const fragments = branches.map((branch) => this.resolvePluginFragment(draft, branch));

    const hasFragment =
      fragments.some(isFragment) ||
      branches.some((branch) => this.findFragmentChoice(draft, branch) !== null);

    if (hasFragment) {
      return choice;
    }

    const hasValue = fragments.some((fragment) => fragment !== undefined);
    return hasValue && "error" in this.resolvePlainValue(expression) ? choice : null;
  }

  private addChoice(
    draft: VersionDraft,
    { choice, expression }: FragmentChoice,
  ): readonly VersionDraft[] {
    return choice.listOutcomes(draft.conditions).flatMap((outcome) => {
      return this.addBranch(draft, { choice, expression, outcome });
    });
  }

  private addBranch(
    draft: VersionDraft,
    { choice, expression, outcome }: ChosenBranch,
  ): readonly VersionDraft[] {
    const node = outcome.holds ? choice.whenTrue : choice.whenFalse;
    const { template } = expression;
    const [start, end] = expression.range;
    const [nodeStart, nodeEnd] = node.range;
    const isPresent = expression.isPresent || node === choice.presentValue;

    const version = draft.createFork(outcome.conditions);
    version.addSkipped(this.getOriginal([start, nodeStart], template));
    const drafts = this.addExpression(version, { node, range: node.range, isPresent, template });
    drafts.forEach((each) => each.addSkipped(this.getOriginal([nodeEnd, end], template)));
    return drafts;
  }

  private addFragment(
    draft: VersionDraft,
    { expression, fragment }: ResolvedExpression,
  ): readonly VersionDraft[] {
    const { node, range, isPresent, template } = expression;

    const { sql, values, ...options }: ExpressionSql = fragment ?? { sql: "$N", values: [node] };

    const parameters: Parameter[] = [];
    const written = template.usedAt === null ? ast.estree.listDescendants(node) : [];

    for (const value of values) {
      const parameter =
        fragment === undefined && !template.isNested
          ? this.resolvePlainValue(expression)
          : this.resolveParameter(value, options);

      if ("error" in parameter) {
        return this.stop({ kind: "invalid", message: parameter.error, node });
      }

      const nullable = isPresent && value === node ? "no" : parameter.nullable;
      const known = { ...parameter, nullable };
      parameters.push(written.includes(value) ? known : toCheckedLater(known));
    }

    draft.addFragment({ original: this.getOriginal(range, template), sql, parameters });
    return [draft];
  }

  private stop(stopped: StoppedQuery): readonly VersionDraft[] {
    this.stopped ??= stopped;
    return [];
  }

  private resolvePlainValue({ node, isPresent }: InterpolatedExpression) {
    const { facts } = this.context;
    return facts?.resolveParameter(facts.createRef(node), { isPresent }) ?? UNTYPED_PARAMETER;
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
      return facts.resolveParameter(ref, { isPresent: false });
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

  private resolvePluginFragment(
    draft: VersionDraft,
    { node, template }: InterpolatedExpression,
  ): ExpressionSql | false | undefined {
    const { facts, plugins } = this.context;

    if (facts === null || plugins.length === 0) {
      return undefined;
    }

    const precedingSQL = draft.sql.slice(template.start);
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
  const { parent } = inner;
  return inner === outer || (parent ? isWithin(parent, outer) : false);
}

function isFragment(fragment: ExpressionSql | false | undefined): boolean {
  if (fragment === undefined || fragment === false) {
    return fragment === false;
  }

  return fragment.template !== undefined || !VALUE_WITH_CAST.test(fragment.sql);
}

const MAX_VERSIONS = 64;
const VALUE_WITH_CAST = /^\$N(::[\w".]+(\[\])*)?$/;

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
