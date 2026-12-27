import {
  ast,
  type ExpressionSql,
  type OptionalSqlParts,
  type SafeQLPlugin,
  type SqlParts,
} from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import {
  canHold,
  ConditionReader,
  toConditionsKey,
  type Choice,
  type ConditionOutcome,
  type Conditions,
} from "./conditions";
import { readMaxQueryVersions, SettingCommentReader } from "./setting-comments";
import type { Parameter, TsTypeFactsResolver } from "./typefacts-ts";
import {
  createUntypedParameter,
  VersionDraft,
  type Original,
  type QueryVersion,
} from "./query-draft";

interface SourceContext {
  readonly facts: TsTypeFactsResolver | null;
  readonly sourceCode: Readonly<TSESLint.SourceCode>;
  readonly plugins: readonly SafeQLPlugin[];
  readonly sendsTypes: boolean;
  readonly sendsUntypedValues: boolean;
  readonly maxVersions: number;
}

interface InvalidQuery {
  readonly kind: "invalid";
  readonly message: string;
  readonly node: TSESTree.Expression;
  readonly loc?: TSESTree.SourceLocation;
}

export type SourceQuery =
  | { kind: "query"; versions: readonly QueryVersion[]; hasEveryVersion: boolean }
  | { kind: "skip" }
  | InvalidQuery;

type StoppedQuery = Exclude<SourceQuery, { kind: "query" }>;

interface TemplateContext {
  readonly start: number;
  readonly isNested: boolean;
  readonly conditions: Conditions;
  readonly usedAt: TSESTree.Range | null;
  readonly usedBy: TSESTree.Expression | null;
  readonly openVariables: readonly TSESTree.Expression[];
  readonly plainValues: readonly TSESTree.Expression[];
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

interface PluginFragment {
  readonly fragment: ExpressionSql;
  readonly expression: InterpolatedExpression;
}

interface JoinedParts {
  readonly parts: SqlParts;
  readonly expression: InterpolatedExpression;
}

interface FragmentChoice {
  readonly choice: Choice;
  readonly expression: InterpolatedExpression;
}

interface ChoicePaths {
  readonly usedBy: TSESTree.Expression | null;
  readonly known: Conditions;
  readonly paths: readonly Conditions[];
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
  private readonly settings: SettingCommentReader;
  private maxVersions: number;
  private stopped: StoppedQuery | null = null;
  private isOverLimit = false;
  private hasUnknownParts = false;
  private paths: Map<string, Conditions> | null = null;
  private readonly choicePaths = new Map<TSESTree.Expression, Set<string>>();
  private readonly shortestLengths = new Map<TSESTree.Expression, number>();

  constructor(
    private readonly quasi: TSESTree.TemplateLiteral,
    private readonly context: SourceContext,
  ) {
    const checksChoices = context.plugins.some((plugin) => plugin.checksChoices);
    this.conditions = checksChoices && context.facts ? new ConditionReader(context.facts) : null;
    this.settings = new SettingCommentReader(context.sourceCode);
    this.maxVersions = context.maxVersions;
  }

  build(): SourceQuery {
    for (const { text, loc } of this.settings.listComments(this.quasi)) {
      const maxVersions = readMaxQueryVersions(text);

      if (maxVersions === null) {
        const message = `SafeQL can't read "${text}". Write it like "-- @safeql maxQueryVersions=256".`;
        return { kind: "invalid", message, node: this.quasi, loc };
      }

      this.maxVersions = maxVersions;
    }

    const every = this.buildEveryVersion();
    const drafts = this.isOverLimit ? this.buildVersionPerPath() : every;

    if (this.stopped !== null) {
      return this.stopped;
    }

    const versions = drafts.map((draft) => draft.build(this.context.sendsTypes));
    return { kind: "query", versions, hasEveryVersion: !this.isOverLimit };
  }

  private buildEveryVersion(): readonly VersionDraft[] {
    const drafts = this.buildVersion([]);

    return this.hasUnknownParts && drafts.length > 1
      ? drafts.flatMap(({ conditions }) => this.buildVersion(conditions))
      : drafts;
  }

  private buildVersion(conditions: Conditions): readonly VersionDraft[] {
    const context: TemplateContext = {
      start: 0,
      isNested: false,
      conditions: [],
      usedAt: null,
      usedBy: null,
      openVariables: [],
      plainValues: [],
    };

    const purpose = this.context.sendsUntypedValues ? "sent-without-types" : "sent";
    const draft = new VersionDraft(conditions, purpose);
    return this.addTemplate(draft, { template: this.quasi, context });
  }

  private buildVersionPerPath(): readonly VersionDraft[] {
    const paths = new Map<string, Conditions>([["", []]]);
    this.paths = paths;
    const versions: VersionDraft[] = [];

    for (const conditions of paths.values()) {
      versions.push(...this.buildVersion(conditions));
    }

    return versions;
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

      if (this.isAboveLimit(drafts)) {
        return [];
      }
    }

    return drafts;
  }

  private isAboveLimit(drafts: readonly VersionDraft[]): boolean {
    this.isOverLimit ||= drafts.length > Math.max(1, this.maxVersions);
    return this.isOverLimit && this.paths === null;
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
    if (this.isAboveLimit([draft])) {
      return [];
    }

    const fragment = this.resolvePluginFragment(draft, expression);

    if (fragment) {
      return this.addPluginFragment(draft, { expression, fragment });
    }

    const source = this.findChoiceVariable(expression) ?? expression;
    const choice = this.findFragmentChoice(draft, source);

    if (choice !== null) {
      return this.addChoice(draft, { choice, expression: source });
    }

    return fragment === false
      ? this.stop({ kind: "skip" })
      : this.addFragment(draft, { expression, fragment });
  }

  private addPluginFragment(
    draft: VersionDraft,
    { expression, fragment }: PluginFragment,
  ): readonly VersionDraft[] {
    const { template, parts, plainValues = [] } = fragment;
    const source = { ...expression, template: { ...expression.template, plainValues } };

    if (template !== undefined) {
      return this.addNestedTemplate(draft, { expression: source, template });
    }

    return parts === undefined
      ? this.addFragment(draft, { expression, fragment })
      : this.addParts(draft, { expression: source, parts });
  }

  private addParts(
    draft: VersionDraft,
    { expression, parts }: JoinedParts,
  ): readonly VersionDraft[] {
    const original = this.getOriginal(expression.range, expression.template);
    let drafts: readonly VersionDraft[] = [draft];

    for (const part of parts) {
      if (typeof part === "string") {
        drafts.forEach((each) => each.addFragment({ original, sql: part, parameters: [] }));
        continue;
      }

      if ("condition" in part) {
        drafts = drafts.flatMap((each) => {
          return this.addParts(each, { expression, parts: this.findParts(each, part) });
        });

        continue;
      }

      const isInPlace = isWithin(part, expression.node);
      const context = isInPlace ? expression.template : toVariableContext(expression, part);
      const template = { ...context, isNested: true };
      const member = { node: part, range: part.range, isPresent: false, template };

      drafts = expression.template.openVariables.includes(part)
        ? this.stop({ kind: "skip" })
        : drafts.flatMap((each) => this.addExpression(each, member));

      if (this.isAboveLimit(drafts)) {
        return [];
      }
    }

    return drafts;
  }

  private findParts(draft: VersionDraft, part: OptionalSqlParts): SqlParts {
    const outcomes = this.conditions?.listOutcomes(part.condition, draft.conditions) ?? [];
    const [holds, ...others] = new Set(outcomes.map((outcome) => outcome.holds));

    if (holds === undefined || others.length > 0) {
      this.hasUnknownParts = true;
      return part.whenUnknown;
    }

    return holds ? part.whenTrue : part.whenFalse;
  }

  private addNestedTemplate(
    draft: VersionDraft,
    { template, expression }: NestedTemplate,
  ): readonly VersionDraft[] {
    const { template: context, range } = expression;
    const isInPlace = isWithin(template, expression.node);
    const [comment] = this.settings.listComments(template);

    if (comment !== undefined) {
      const message = "SafeQL reads this setting only in the query itself, not in a fragment.";
      const isWritten = isInPlace && context.usedAt === null;
      const loc = isWritten ? comment.loc : this.getLocation(context.usedAt ?? range);
      return this.stop({ kind: "invalid", message, node: template, loc });
    }

    if (!isInPlace) {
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

  private findChoiceVariable(expression: InterpolatedExpression): InterpolatedExpression | null {
    const node = ast.estree.unwrap(expression.node);
    const types = this.context.facts?.contexts.types;

    if (node.type !== "Identifier" || types === undefined || types.isReassignable(node)) {
      return null;
    }

    const initializer = types.resolveInitializer(node);

    return initializer === null || expression.template.openVariables.includes(initializer)
      ? null
      : { ...expression, node: initializer, template: toVariableContext(expression, initializer) };
  }

  private findFragmentChoice(
    draft: VersionDraft,
    expression: InterpolatedExpression,
  ): Choice | null {
    const choice = this.conditions?.readChoice(expression.node) ?? null;

    if (choice === null) {
      return null;
    }

    const branches = [choice.whenTrue, choice.whenFalse]
      .map((node) => ({ ...expression, node }))
      .map((branch) => this.findChoiceVariable(branch) ?? branch);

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
    if (this.maxVersions === 0) {
      return this.stop({ kind: "skip" });
    }

    const outcomes = choice.listOutcomes(draft.conditions);

    if (this.paths === null) {
      const drafts = outcomes.flatMap((outcome) => {
        return this.addBranch(draft, { choice, expression, outcome });
      });

      return this.isAboveLimit(drafts) ? [] : drafts;
    }

    const { template } = expression;
    const { conditions: known, usedBy } = template;
    const paths = choice.listOutcomes(known).map(({ conditions }) => conditions);
    this.addPaths(choice, { usedBy, known, paths });

    const [outcome] = outcomes.toSorted((first, second) => {
      const [length, other] = [first, second].map(({ holds }) => {
        const node = holds ? choice.whenTrue : choice.whenFalse;
        return this.getShortestLength(draft, { ...expression, node });
      });

      return length - other;
    });

    const conditions = paths.find((path) => canHold(path, outcome.conditions)) ?? [];
    const branch = { ...expression, template: { ...template, conditions } };
    return this.addBranch(draft, { choice, expression: branch, outcome });
  }

  private addPaths({ whenTrue }: Choice, { usedBy, known, paths }: ChoicePaths) {
    const added = this.choicePaths.get(whenTrue) ?? new Set();
    this.choicePaths.set(whenTrue, added);
    const [usedFrom] = usedBy?.range ?? [];

    for (const path of paths) {
      const key = `${usedFrom} ${toConditionsKey(path.slice(known.length))}`;

      if (!added.has(key)) {
        added.add(key);
        this.paths?.set(toConditionsKey(path), path);
      }
    }
  }

  private getShortestLength(draft: VersionDraft, expression: InterpolatedExpression): number {
    const { node } = expression;
    const measured = this.shortestLengths.get(node);

    if (measured !== undefined) {
      return measured;
    }

    this.shortestLengths.set(node, 0);
    const length = this.countCharacters(draft, expression);
    this.shortestLengths.set(node, length);
    return length;
  }

  private countCharacters(draft: VersionDraft, expression: InterpolatedExpression): number {
    const getLength = (node: TSESTree.Expression) => {
      return this.getShortestLength(draft, { ...expression, node });
    };

    const fragment = this.resolvePluginFragment(draft, expression);

    if (fragment) {
      const { sql, template } = fragment;

      return template === undefined
        ? sql.length
        : countAll([
            ...template.quasis.map(({ value }) => value.raw.length),
            ...template.expressions.map(getLength),
          ]);
    }

    const source = this.findChoiceVariable(expression) ?? expression;
    const choice = this.findFragmentChoice(draft, source);
    return choice ? Math.min(getLength(choice.whenTrue), getLength(choice.whenFalse)) : 1;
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
      const isTyped = !template.isNested || template.plainValues.includes(value);

      const parameter =
        fragment === undefined && isTyped
          ? this.resolvePlainValue(expression)
          : this.resolveParameter(value, options);

      if ("error" in parameter) {
        const { usedAt } = template;
        const loc = usedAt === null ? undefined : this.getLocation(usedAt);
        return this.stop({ kind: "invalid", message: parameter.error, node, loc });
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
    const { facts, sendsUntypedValues } = this.context;

    if (facts && sendsUntypedValues) {
      return facts.resolveDriverParameter(node);
    }

    return (
      facts?.resolveParameter(facts.createRef(node), { isPresent }) ?? createUntypedParameter()
    );
  }

  private resolveParameter(
    value: TSESTree.Expression,
    { plainValues = [], canReplaceValues = false }: Partial<ExpressionSql>,
  ) {
    const { facts } = this.context;

    if (facts === null) {
      return createUntypedParameter();
    }

    const ref = facts.createRef(value);

    if (plainValues.includes(value)) {
      return facts.resolveParameter(ref, { isPresent: false });
    }

    const known = canReplaceValues ? facts.resolveReplaceableFacts(ref) : facts.resolveFacts(ref);
    return { strategy: null, ...known };
  }

  private getLocation([start, end]: TSESTree.Range): TSESTree.SourceLocation {
    const { sourceCode } = this.context;
    return { start: sourceCode.getLocFromIndex(start), end: sourceCode.getLocFromIndex(end) };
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
    const expression = facts.contexts.buildExpressionContext(node, precedingSQL);
    const context = { ...expression, readsTemplates: true };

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
  { node, range, template }: InterpolatedExpression,
  initializer: TSESTree.Expression,
): TemplateContext {
  return {
    ...template,
    isNested: true,
    usedAt: template.usedAt ?? range,
    usedBy: node,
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

  return (fragment.template ?? fragment.parts) !== undefined || !VALUE_WITH_CAST.test(fragment.sql);
}

function countAll(numbers: readonly number[]): number {
  return numbers.reduce((total, number) => total + number, 0);
}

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
