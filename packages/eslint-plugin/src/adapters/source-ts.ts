import type { ParameterTypeFacts, QuerySourceMapEntry, QueryUnit } from "@ts-safeql/engine";
import { ast, quoteLiteral, type ExpressionSql, type SafeQLPlugin } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import {
  canHold,
  ConditionReader,
  formatConditions,
  type Choice,
  type ConditionOutcome,
  type Conditions,
} from "./conditions";
import { readMaxQueryVersions, SettingCommentReader } from "./setting-comments";
import { SqlTextScanner } from "./sql-text";
import type { Parameter, ParameterFacts, TsTypeFactsResolver } from "./typefacts-ts";

interface SourceContext {
  readonly facts: TsTypeFactsResolver | null;
  readonly sourceCode: Readonly<TSESLint.SourceCode>;
  readonly plugins: readonly SafeQLPlugin[];
  readonly sendsTypes: boolean;
  readonly maxVersions: number;
}

export interface QueryVersion {
  readonly conditions: Conditions;
  readonly path: Conditions;
  readonly sql: QueryUnit["sql"];
  readonly params: QueryUnit["params"];
  readonly sourcemaps: QueryUnit["sourcemaps"];
  readonly sent: QueryUnit["sent"];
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

type Original = QuerySourceMapEntry["original"];

type StoppedQuery = Exclude<SourceQuery, { kind: "query" }>;

interface TemplateContext {
  readonly start: number;
  readonly isNested: boolean;
  readonly conditions: Conditions;
  readonly usedAt: TSESTree.Range | null;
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
  readonly parts: NonNullable<ExpressionSql["parts"]>;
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
  private readonly conditions: ConditionReader;
  private readonly settings: SettingCommentReader;
  private maxVersions: number;
  private stopped: StoppedQuery | null = null;
  private isOverLimit = false;
  private paths: Map<string, Conditions> | null = null;

  constructor(
    private readonly quasi: TSESTree.TemplateLiteral,
    private readonly context: SourceContext,
  ) {
    this.conditions = new ConditionReader(context.sourceCode);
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

    const every = this.buildVersion([]);
    const drafts = this.isOverLimit ? this.buildVersionPerPath() : every;

    if (this.stopped !== null) {
      return this.stopped;
    }

    const versions = drafts.map((draft) => draft.build(this.context.sendsTypes));
    return { kind: "query", versions, hasEveryVersion: !this.isOverLimit };
  }

  private buildVersion(conditions: Conditions): readonly VersionDraft[] {
    const context: TemplateContext = {
      start: 0,
      isNested: false,
      conditions: [],
      usedAt: null,
      openVariables: [],
      plainValues: [],
    };

    return this.addTemplate(new VersionDraft(conditions, conditions), {
      template: this.quasi,
      context,
    });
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

    if (template.usedAt === null) {
      return draft.addSource(raw);
    }

    draft.addFragment({
      original: this.getOriginal(template.usedAt, template),
      sql: cooked ?? raw,
      parameters: [],
    });
  }

  private addExpression(
    draft: VersionDraft,
    expression: InterpolatedExpression,
  ): readonly VersionDraft[] {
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

  private addNestedTemplate(
    draft: VersionDraft,
    { template, expression }: NestedTemplate,
  ): readonly VersionDraft[] {
    const [comment] = this.settings.listComments(template);

    if (comment !== undefined) {
      const message = "SafeQL reads this setting only in the query itself, not in a fragment.";
      return this.stop({ kind: "invalid", message, node: template, loc: comment.loc });
    }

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
    const choice = this.conditions.readChoice(expression.node);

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
    if (this.maxVersions === 0) {
      return this.stop({ kind: "skip" });
    }

    const outcomes = choice.listOutcomes(draft.conditions);

    if (this.paths === null) {
      return outcomes.flatMap((outcome) => {
        return this.addBranch(draft, { choice, expression, outcome });
      });
    }

    const { template } = expression;

    const paths = choice.listOutcomes(template.conditions).map(({ conditions }) => conditions);
    paths.forEach((path) => this.paths?.set(formatConditions(path), path));

    const drafts = outcomes.flatMap((outcome) => {
      const conditions = paths.find((path) => canHold(path, outcome.conditions)) ?? [];
      const branch = { ...expression, template: { ...template, conditions } };
      return this.addBranch(draft, { choice, expression: branch, outcome });
    });

    return drafts.toSorted((first, second) => first.sql.length - second.sql.length).slice(0, 1);
  }

  private addBranch(
    draft: VersionDraft,
    { choice, expression, outcome }: ChosenBranch,
  ): readonly VersionDraft[] {
    const node = outcome.holds ? choice.whenTrue : choice.whenFalse;
    const { template } = expression;
    const [start, end] = expression.range;
    const [nodeStart, nodeEnd] = node.range;
    const isPresent = node === choice.presentValue;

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
    const { node, range, template } = expression;

    const { sql, values, ...options }: ExpressionSql = fragment ?? { sql: "$N", values: [node] };

    const parameters: Parameter[] = [];
    const written = template.usedAt === null ? ast.estree.listDescendants(node) : [];

    for (const value of values) {
      const resolved =
        fragment === undefined
          ? this.resolvePlainValue(expression)
          : this.resolveParameter(value, options);

      const isUntyped = template.isNested && !template.plainValues.includes(value);
      const parameter = "error" in resolved && isUntyped ? UNTYPED_PARAMETER : resolved;

      if ("error" in parameter) {
        return this.stop({ kind: "invalid", message: parameter.error, node });
      }

      parameters.push(written.includes(value) ? parameter : allowLaterNullCheck(parameter));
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
  return inner.range[0] >= outer.range[0] && inner.range[1] <= outer.range[1];
}

function isFragment(fragment: ExpressionSql | false | undefined): boolean {
  if (fragment === undefined || fragment === false) {
    return fragment === false;
  }

  return (fragment.template ?? fragment.parts) !== undefined || !VALUE_WITH_CAST.test(fragment.sql);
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

function allowLaterNullCheck(parameter: Parameter): Parameter {
  return parameter.nullable === "yes" ? { ...parameter, nullable: "unknown" } : parameter;
}

interface AddFragmentOptions {
  readonly original: Original;
  readonly sql: string;
  readonly parameters: readonly Parameter[];
}

interface AddPlaceholderOptions extends ParameterFacts {
  readonly values?: ParameterTypeFacts["values"];
  readonly cast?: string;
}

class VersionDraft {
  private readonly checked = new QueryDraft("checked");
  private readonly sent = new QueryDraft("sent");

  constructor(
    readonly conditions: Conditions,
    private readonly path: Conditions,
  ) {}

  get sql(): string {
    return this.checked.sql;
  }

  createFork(conditions: Conditions): VersionDraft {
    const fork = new VersionDraft(conditions, this.path);
    fork.checked.addDraft(this.checked);
    fork.sent.addDraft(this.sent);
    return fork;
  }

  build(sendsTypes: boolean): QueryVersion {
    const checked = this.checked.build();
    const sent = this.sent.build();
    const isSame = sendsTypes || sent.sql === checked.sql;
    const { conditions, path } = this;
    return { conditions, path, ...checked, sent: isSame ? undefined : sent };
  }

  addSource(text: string) {
    this.checked.addSource(text);
    this.sent.addSource(text);
  }

  addSkipped(original: Original) {
    this.addFragment({ original, sql: "", parameters: [] });
  }

  addFragment(fragment: AddFragmentOptions) {
    this.checked.addFragment(fragment);
    this.sent.addFragment(fragment);
  }
}

class QueryDraft {
  sql = "";
  private readonly params: ParameterTypeFacts[] = [];
  private readonly sourcemaps: QuerySourceMapEntry[] = [];

  constructor(private readonly purpose: "checked" | "sent") {}

  addDraft({ sql, params, sourcemaps }: QueryDraft) {
    this.sql += sql;
    this.params.push(...params);
    this.sourcemaps.push(...sourcemaps);
  }

  build() {
    const { sql, params, sourcemaps } = this;
    return { sql, params, sourcemaps };
  }

  addSource(text: string) {
    this.sql += text;
  }

  addFragment({ original, sql, parameters }: AddFragmentOptions) {
    const text = new SqlTextScanner(sql).replacePlaceholders((position) => {
      return this.addParameter(parameters.at(position) ?? UNTYPED_PARAMETER);
    });

    const generated = { start: this.sql.length, end: this.sql.length + text.length, text };
    this.sourcemaps.push({ original, generated });
    this.sql += text;
  }

  private addParameter({ strategy, ...facts }: Parameter): string {
    switch (strategy?.kind) {
      case "literal": {
        const { value, cast } = strategy;

        if (cast === "text") {
          return quoteLiteral(value);
        }

        return this.purpose === "checked"
          ? value
          : this.addPlaceholder({ ...facts, cast: findSentCast(cast) });
      }
      case "one-of": {
        const values = { oneOf: strategy.values, isList: strategy.isList };
        return this.addPlaceholder({ ...facts, values });
      }
      case "cast": {
        const cast = this.purpose === "checked" ? strategy.cast : findSentCast(strategy.cast);
        return this.addPlaceholder({ ...facts, cast });
      }
      case undefined:
        return this.addPlaceholder(facts);
    }
  }

  private addPlaceholder({ cast, ...facts }: AddPlaceholderOptions): string {
    const index = this.params.length + 1;
    this.params.push({ index, ...facts });
    return cast === undefined ? `$${index}` : `$${index}::${cast}`;
  }
}

function findSentCast(cast: string): string | undefined {
  return SENT_WITHOUT_TYPE.test(cast) ? undefined : cast;
}

const SENT_WITHOUT_TYPE = /^(int|text)(\[\])*$/;

const UNTYPED_PARAMETER = { strategy: null, nullable: "unknown" } as const;
