import type { ParameterTypeFacts, QuerySourceMapEntry, QueryUnit } from "@ts-safeql/engine";
import { ast, quoteLiteral, type ExpressionSql, type SafeQLPlugin } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { ConditionReader, type ConditionOutcome, type Conditions } from "./conditions";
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
}

interface InterpolatedExpression<Node extends TSESTree.Expression = TSESTree.Expression> {
  readonly node: Node;
  readonly range: TSESTree.Range;
  readonly template: TemplateContext;
}

interface AddTemplateOptions {
  readonly template: TSESTree.TemplateLiteral;
  readonly isNested: boolean;
  readonly conditions: Conditions;
}

interface NestedTemplate {
  readonly template: TSESTree.TemplateLiteral;
  readonly expression: InterpolatedExpression;
}

interface ChosenBranch {
  readonly choice: InterpolatedExpression<TSESTree.ConditionalExpression>;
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
  private branches: Map<TSESTree.Expression, Conditions> | null = null;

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
    const drafts = this.isOverLimit ? this.buildVersionPerBranch() : every;

    if (this.stopped !== null) {
      return this.stopped;
    }

    const versions = drafts.map((draft) => draft.build(this.context.sendsTypes));
    return { kind: "query", versions, hasEveryVersion: !this.isOverLimit };
  }

  private buildVersion(conditions: Conditions): readonly VersionDraft[] {
    return this.addTemplate(new VersionDraft(conditions), {
      template: this.quasi,
      isNested: false,
      conditions: [],
    });
  }

  private buildVersionPerBranch(): readonly VersionDraft[] {
    const branches = new Map<TSESTree.Expression, Conditions>([[this.quasi, []]]);
    this.branches = branches;
    const versions: VersionDraft[] = [];

    for (const conditions of branches.values()) {
      versions.push(...this.buildVersion(conditions));
    }

    return versions;
  }

  private addTemplate(
    draft: VersionDraft,
    { template, ...options }: AddTemplateOptions,
  ): readonly VersionDraft[] {
    const { quasis, expressions } = template;
    const [head, ...rest] = quasis;
    const context = { ...options, start: draft.sql.length };
    draft.addSource(head.value.raw);
    let drafts: readonly VersionDraft[] = [draft];

    for (const [index, element] of rest.entries()) {
      const range = getInterpolationRange(quasis[index], element);
      const expression = { node: expressions[index], range, template: context };
      drafts = drafts.flatMap((each) => this.addExpression(each, expression));
      drafts.forEach((each) => each.addSource(element.value.raw));

      if (drafts.length > Math.max(1, this.maxVersions)) {
        this.isOverLimit = true;
        return [];
      }
    }

    return drafts;
  }

  private addExpression(
    draft: VersionDraft,
    expression: InterpolatedExpression,
  ): readonly VersionDraft[] {
    const fragment = this.resolvePluginFragment(draft, expression);

    if (fragment === false) {
      return this.stop({ kind: "skip" });
    }

    if (fragment?.template !== undefined) {
      return this.addNestedTemplate(draft, { expression, template: fragment.template });
    }

    if (fragment === undefined) {
      const choice = this.findFragmentChoice(draft, expression);

      if (choice !== null) {
        return this.addChoice(draft, { ...expression, node: choice });
      }
    }

    return this.addFragment(draft, { expression, fragment });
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

    const [start, end] = expression.range;
    const [templateStart, templateEnd] = template.range;
    const { conditions } = expression.template;
    draft.addSkipped(this.getOriginal([start, templateStart + 1]));
    const drafts = this.addTemplate(draft, { template, isNested: true, conditions });
    drafts.forEach((each) => each.addSkipped(this.getOriginal([templateEnd - 1, end])));
    return drafts;
  }

  private findFragmentChoice(
    draft: VersionDraft,
    expression: InterpolatedExpression,
  ): TSESTree.ConditionalExpression | null {
    const choice = ast.estree.unwrap(expression.node);

    if (choice.type !== "ConditionalExpression") {
      return null;
    }

    const hasFragment = [choice.consequent, choice.alternate].some((node) => {
      const branch = { ...expression, node };

      return (
        isFragment(this.resolvePluginFragment(draft, branch)) ||
        this.findFragmentChoice(draft, branch) !== null
      );
    });

    return hasFragment ? choice : null;
  }

  private addChoice(
    draft: VersionDraft,
    choice: InterpolatedExpression<TSESTree.ConditionalExpression>,
  ): readonly VersionDraft[] {
    if (this.maxVersions === 0) {
      return this.stop({ kind: "skip" });
    }

    const { test } = choice.node;
    const outcomes = this.conditions.listOutcomes(test, draft.conditions);

    if (this.branches === null) {
      return outcomes.flatMap((outcome) => this.addBranch(draft, { choice, outcome }));
    }

    for (const outcome of this.conditions.listOutcomes(test, choice.template.conditions)) {
      const branch = findBranch(choice.node, outcome);
      this.branches.set(branch, this.branches.get(branch) ?? outcome.conditions);
    }

    const [outcome] = outcomes;
    return this.addBranch(draft, { choice, outcome });
  }

  private addBranch(
    draft: VersionDraft,
    { choice, outcome }: ChosenBranch,
  ): readonly VersionDraft[] {
    const node = findBranch(choice.node, outcome);
    const conditions = this.branches?.get(node) ?? [];
    const template = { ...choice.template, conditions };
    const [start, end] = choice.range;
    const [nodeStart, nodeEnd] = node.range;

    const version = draft.createFork(outcome.conditions);
    version.addSkipped(this.getOriginal([start, nodeStart]));
    const drafts = this.addExpression(version, { node, range: node.range, template });
    drafts.forEach((each) => each.addSkipped(this.getOriginal([nodeEnd, end])));
    return drafts;
  }

  private addFragment(
    draft: VersionDraft,
    { expression: { node, range, template }, fragment }: ResolvedExpression,
  ): readonly VersionDraft[] {
    const { sql, values, ...options }: ExpressionSql = fragment ?? {
      sql: "$N",
      values: [node],
      plainValues: [node],
    };

    const parameters: Parameter[] = [];
    const written = ast.estree.listDescendants(node);

    for (const value of values) {
      const resolved = this.resolveParameter(value, options);
      const parameter = "error" in resolved && template.isNested ? UNTYPED_PARAMETER : resolved;

      if ("error" in parameter) {
        return this.stop({ kind: "invalid", message: parameter.error, node });
      }

      parameters.push(written.includes(value) ? parameter : allowLaterNullCheck(parameter));
    }

    draft.addFragment({ original: this.getOriginal(range), sql, parameters });
    return [draft];
  }

  private stop(stopped: StoppedQuery): readonly VersionDraft[] {
    this.stopped ??= stopped;
    return [];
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

  private getOriginal([start, end]: TSESTree.Range): Original {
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

function findBranch(
  { consequent, alternate }: TSESTree.ConditionalExpression,
  { holds }: ConditionOutcome,
): TSESTree.Expression {
  return holds ? consequent : alternate;
}

function isFragment(fragment: ExpressionSql | false | undefined): boolean {
  if (fragment === undefined || fragment === false) {
    return fragment === false;
  }

  return fragment.template !== undefined || !VALUE_WITH_CAST.test(fragment.sql);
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

  constructor(readonly conditions: Conditions) {}

  get sql(): string {
    return this.checked.sql;
  }

  createFork(conditions: Conditions): VersionDraft {
    const fork = new VersionDraft(conditions);
    fork.checked.addDraft(this.checked);
    fork.sent.addDraft(this.sent);
    return fork;
  }

  build(sendsTypes: boolean): QueryVersion {
    const checked = this.checked.build();
    const sent = this.sent.build();
    const isSame = sendsTypes || sent.sql === checked.sql;
    return { conditions: this.conditions, ...checked, sent: isSame ? undefined : sent };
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
