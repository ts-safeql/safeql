import type { ParameterTypeFacts, QuerySourceMapEntry, QueryUnit } from "@ts-safeql/engine";
import { ast, quoteLiteral, type ExpressionSql, type SafeQLPlugin } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import type { Parameter, ParameterFacts, TsTypeFactsResolver } from "./typefacts-ts";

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

type Original = QuerySourceMapEntry["original"];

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

interface AddFragmentOptions {
  readonly original: Original;
  readonly sql: string;
  readonly parameters: readonly Parameter[];
}

interface AddPlaceholderOptions extends ParameterFacts {
  readonly values?: ParameterTypeFacts["values"];
  readonly string?: ParameterTypeFacts["string"];
  readonly cast?: string;
}

class QueryDraft {
  sql = "";
  private index = 0;
  private readonly params: ParameterTypeFacts[] = [];
  private readonly sourcemaps: QuerySourceMapEntry[] = [];

  constructor(private readonly purpose: "checked" | "sent") {}

  build() {
    const { sql, params, sourcemaps } = this;
    return { sql, params, sourcemaps };
  }

  addSource(text: string) {
    this.sql += text;
  }

  addFragment({ original, sql, parameters }: AddFragmentOptions) {
    const text = new PluginPlaceholderScanner(sql).replace((position) => {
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
        const isString = /^text(\[\])*$/.test(strategy.cast);
        const string = isString ? { isList: strategy.cast !== "text" } : undefined;
        return this.addPlaceholder({ ...facts, string, cast });
      }
      case undefined:
        return this.addPlaceholder(facts);
    }
  }

  private addPlaceholder({ cast, ...facts }: AddPlaceholderOptions): string {
    this.index += 1;
    const { index } = this;
    this.params.push({ index, ...facts });
    return cast === undefined ? `$${index}` : `$${index}::${cast}`;
  }
}

function findSentCast(cast: string): string | undefined {
  return SENT_WITHOUT_TYPE.test(cast) ? undefined : cast;
}

const SENT_WITHOUT_TYPE = /^(int|text)(\[\])*$/;

const UNTYPED_PARAMETER = { strategy: null, nullable: "unknown" } as const;

export class PluginPlaceholderScanner {
  constructor(private readonly text: string) {}

  replace(getReplacement: (position: number) => string): string {
    const { text } = this;
    let position = 0;
    let output = "";
    let cursor = 0;

    while (cursor < text.length) {
      const end = this.findOpaqueEnd(cursor);

      if (end !== null) {
        output += text.slice(cursor, end);
        cursor = end;
        continue;
      }

      if (text.startsWith("$N", cursor) && !/[A-Za-z0-9_]/.test(text[cursor + 2] ?? "")) {
        output += getReplacement(position);
        position += 1;
        cursor += 2;
        continue;
      }

      output += text[cursor];
      cursor += 1;
    }

    return output;
  }

  private findOpaqueEnd(cursor: number): number | null {
    const { text } = this;
    const [dollarQuote] = /^\$[A-Za-z_][A-Za-z0-9_]*?\$|^\$\$/.exec(text.slice(cursor)) ?? [];

    if (dollarQuote) {
      return this.findDelimiterEnd(dollarQuote, cursor + dollarQuote.length);
    }

    if (text.startsWith("--", cursor)) {
      return this.findLineEnd(cursor + 2);
    }

    if (text.startsWith("/*", cursor)) {
      return this.findDelimiterEnd("*/", cursor + 2);
    }

    const quote = text[cursor];

    switch (quote) {
      case "'":
      case '"':
        return this.findQuotedEnd(cursor, quote);
      default:
        return null;
    }
  }

  private findDelimiterEnd(delimiter: string, from: number): number {
    const at = this.text.indexOf(delimiter, from);
    return at === -1 ? this.text.length : at + delimiter.length;
  }

  private findLineEnd(from: number): number {
    const at = this.text.indexOf("\n", from);
    return at === -1 ? this.text.length : at;
  }

  private findQuotedEnd(start: number, quote: string): number {
    const { text } = this;
    let cursor = start + 1;

    while (cursor < text.length) {
      if (text[cursor] !== quote) {
        cursor += 1;
        continue;
      }

      if (text[cursor + 1] !== quote) {
        return cursor + 1;
      }

      cursor += 2;
    }

    return text.length;
  }
}
