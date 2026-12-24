import type { ParameterTypeFacts, QuerySourceMapEntry, QueryUnit } from "@ts-safeql/engine";
import { quoteLiteral, type ExpressionSql, type SafeQLPlugin } from "@ts-safeql/plugin-utils";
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

interface AddParameterOptions {
  readonly original: Original;
  readonly parameter: Parameter;
}

export class TemplateQueryBuilder {
  private readonly checked = new QueryDraft();
  private readonly sent = new QueryDraft();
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

    if (fragment !== undefined) {
      this.addFragment(original, fragment);
      return null;
    }

    const { facts } = this.context;
    const parameter = facts?.resolveParameter(facts.createRef(expression)) ?? UNTYPED_PARAMETER;

    if ("error" in parameter) {
      return { kind: "invalid", message: parameter.error, node: expression };
    }

    this.addParameter({ original, parameter });
    return null;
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

  private addFragment(original: Original, { sql, values }: ExpressionSql) {
    const { facts } = this.context;

    const parameters = values.map((value) => {
      return facts?.resolveFacts(facts.createRef(value)) ?? UNTYPED_PARAMETER;
    });

    this.drafts.forEach((draft) => draft.addFragment({ original, sql, parameters }));
  }

  private addParameter({ original, parameter }: AddParameterOptions) {
    const { strategy, nullable, source } = parameter;
    const facts = { original, nullable, source };

    switch (strategy?.kind) {
      case "literal": {
        const { value, cast } = strategy;

        if (cast === "text") {
          this.drafts.forEach((draft) => draft.addText(original, quoteLiteral(value)));
          return;
        }

        this.checked.addText(original, value);
        this.sent.addParameter({ ...facts, cast: findSentCast(cast) });
        return;
      }
      case "one-of": {
        const values = { oneOf: strategy.values, isList: strategy.isList };
        this.drafts.forEach((draft) => draft.addParameter({ ...facts, values }));
        return;
      }
      case "cast":
        this.checked.addParameter({ ...facts, cast: strategy.cast });
        this.sent.addParameter({ ...facts, cast: findSentCast(strategy.cast) });
        return;
      case undefined:
        this.drafts.forEach((draft) => draft.addParameter(facts));
    }
  }
}

interface AddDraftFragmentOptions {
  readonly original: Original;
  readonly sql: string;
  readonly parameters: readonly ParameterFacts[];
}

interface AddDraftParameterOptions extends ParameterFacts {
  readonly original: Original;
  readonly values?: ParameterTypeFacts["values"];
  readonly cast?: string;
}

class QueryDraft {
  sql = "";
  private index = 0;
  private readonly params: ParameterTypeFacts[] = [];
  private readonly sourcemaps: QuerySourceMapEntry[] = [];

  build() {
    const { sql, params, sourcemaps } = this;
    return { sql, params, sourcemaps };
  }

  addSource(text: string) {
    this.sql += text;
  }

  addText(original: Original, text: string) {
    const generated = { start: this.sql.length, end: this.sql.length + text.length, text };
    this.sourcemaps.push({ original, generated });
    this.sql += text;
  }

  addFragment({ original, sql, parameters }: AddDraftFragmentOptions) {
    const first = this.index + 1;
    const { text, nextIndex } = new PluginPlaceholderScanner(sql).replace(this.index);

    this.params.push(
      ...parameters.map(({ nullable, source }, offset) => {
        return { index: first + offset, nullable, source };
      }),
    );

    this.index = nextIndex;
    this.addText(original, text);
  }

  addParameter({ original, nullable, source, values, cast }: AddDraftParameterOptions) {
    this.index += 1;
    const { index } = this;
    this.params.push({ index, nullable, source, values });
    this.addText(original, cast === undefined ? `$${index}` : `$${index}::${cast}`);
  }
}

function findSentCast(cast: string): string | undefined {
  return SENT_WITHOUT_TYPE.test(cast) ? undefined : cast;
}

const SENT_WITHOUT_TYPE = /^(int|text)(\[\])*$/;

const UNTYPED_PARAMETER = { strategy: null, nullable: "unknown" } as const;

type PlaceholderReplacement = { text: string; nextIndex: number };

export class PluginPlaceholderScanner {
  constructor(private readonly text: string) {}

  replace(startIndex: number): PlaceholderReplacement {
    const { text } = this;
    let nextIndex = startIndex;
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
        output += `$${++nextIndex}`;
        cursor += 2;
        continue;
      }

      output += text[cursor];
      cursor += 1;
    }

    return { text: output, nextIndex };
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
