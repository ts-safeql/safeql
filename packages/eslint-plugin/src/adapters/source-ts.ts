import type { ParameterTypeFacts, QuerySourceMapEntry, QueryUnit } from "@ts-safeql/engine";
import { ast, quoteLiteral, type ExpressionSql, type SafeQLPlugin } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { ConditionReader, type Conditions } from "./conditions";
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

interface InterpolatedExpression {
  readonly node: TSESTree.Expression;
  readonly range: TSESTree.Range;
  readonly templateStart: number;
}

interface ResolvedExpression {
  readonly node: TSESTree.Expression;
  readonly range: TSESTree.Range;
  readonly fragment: ExpressionSql | undefined;
}

interface FragmentChoice {
  readonly choice: TSESTree.ConditionalExpression;
  readonly range: TSESTree.Range;
  readonly templateStart: number;
}

interface NestedTemplate {
  readonly template: TSESTree.TemplateLiteral;
  readonly range: TSESTree.Range;
}

export class TemplateQueryBuilder {
  private readonly conditions: ConditionReader;
  private readonly settings: SettingCommentReader;
  private maxVersions: number;
  private hasEveryVersion = true;
  private stopped: StoppedQuery | null = null;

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

    const drafts = this.addTemplate(new VersionDraft(), this.quasi);

    if (this.stopped !== null) {
      return this.stopped;
    }

    const versions = drafts.map((draft) => draft.build(this.context.sendsTypes));
    return { kind: "query", versions, hasEveryVersion: this.hasEveryVersion };
  }

  private addTemplate(
    draft: VersionDraft,
    template: TSESTree.TemplateLiteral,
  ): readonly VersionDraft[] {
    const { quasis, expressions } = template;
    const [head, ...rest] = quasis;
    const templateStart = draft.sql.length;
    draft.addSource(head.value.raw);
    let drafts: readonly VersionDraft[] = [draft];

    for (const [index, element] of rest.entries()) {
      const range = getInterpolationRange(quasis[index], element);
      const expression = { node: expressions[index], range, templateStart };
      drafts = this.filterReached(drafts.flatMap((each) => this.addExpression(each, expression)));
      drafts.forEach((each) => each.addSource(element.value.raw));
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
      return this.addNestedTemplate(draft, { ...expression, template: fragment.template });
    }

    if (fragment === undefined) {
      const choice = this.findFragmentChoice(draft, expression);

      if (choice !== null) {
        return this.addChoice(draft, { ...expression, choice });
      }
    }

    return this.addFragment(draft, { ...expression, fragment });
  }

  private addNestedTemplate(
    draft: VersionDraft,
    { template, range }: NestedTemplate,
  ): readonly VersionDraft[] {
    const [comment] = this.settings.listComments(template);

    if (comment !== undefined) {
      const message = "SafeQL reads this setting only in the query itself, not in a fragment.";
      return this.stop({ kind: "invalid", message, node: template, loc: comment.loc });
    }

    const [start, end] = range;
    const [templateStart, templateEnd] = template.range;
    draft.addSkipped(this.getOriginal([start, templateStart + 1]));
    const drafts = this.addTemplate(draft, template);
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
        this.resolvePluginFragment(draft, branch) !== undefined ||
        this.findFragmentChoice(draft, branch) !== null
      );
    });

    return hasFragment ? choice : null;
  }

  private addChoice(
    draft: VersionDraft,
    { choice, ...expression }: FragmentChoice,
  ): readonly VersionDraft[] {
    if (this.maxVersions === 0) {
      return this.stop({ kind: "skip" });
    }

    const outcomes = this.conditions.listOutcomes(choice.test, draft.conditions);

    return outcomes.flatMap(({ conditions, holds }) => {
      const node = holds ? choice.consequent : choice.alternate;
      const version = draft.createFork({ conditions, chosen: node });
      return this.addExpression(version, { ...expression, node });
    });
  }

  private addFragment(
    draft: VersionDraft,
    { node, range, fragment }: ResolvedExpression,
  ): readonly VersionDraft[] {
    const { sql, values, ...options }: ExpressionSql = fragment ?? {
      sql: "$N",
      values: [node],
      plainValues: [node],
    };

    const parameters: Parameter[] = [];
    const written = ast.estree.listDescendants(node);

    for (const value of values) {
      const parameter = this.resolveParameter(value, options);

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

  private filterReached(drafts: readonly VersionDraft[]): readonly VersionDraft[] {
    if (drafts.length <= Math.max(1, this.maxVersions)) {
      return drafts;
    }

    this.hasEveryVersion = false;
    const reached = new Set<TSESTree.Expression>();

    return drafts.filter(({ chosen }) => {
      const isNeeded = reached.size === 0 || chosen.some((branch) => !reached.has(branch));
      chosen.forEach((branch) => reached.add(branch));
      return isNeeded;
    });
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
    { node, templateStart }: InterpolatedExpression,
  ): ExpressionSql | false | undefined {
    const { facts, plugins } = this.context;

    if (facts === null || plugins.length === 0) {
      return undefined;
    }

    const precedingSQL = draft.sql.slice(templateStart);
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

interface ForkOptions {
  readonly conditions: Conditions;
  readonly chosen: TSESTree.Expression;
}

class VersionDraft {
  conditions: Conditions = [];
  chosen: readonly TSESTree.Expression[] = [];
  private readonly checked = new QueryDraft("checked");
  private readonly sent = new QueryDraft("sent");

  get sql(): string {
    return this.checked.sql;
  }

  createFork({ conditions, chosen }: ForkOptions): VersionDraft {
    const fork = new VersionDraft();
    fork.conditions = conditions;
    fork.chosen = [...this.chosen, chosen];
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
