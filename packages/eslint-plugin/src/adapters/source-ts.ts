import type { ParameterTypeFacts, QuerySourceMapEntry, QueryUnit } from "@ts-safeql/engine";
import { quoteLiteral, type ExpressionSql, type SafeQLPlugin } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import type { Parameter, TsTypeFactsResolver } from "./typefacts-ts";

interface SourceContext {
  readonly facts: TsTypeFactsResolver | null;
  readonly sourceCode: Readonly<TSESLint.SourceCode>;
  readonly plugins: readonly SafeQLPlugin[];
}

export type SourceQuery =
  | {
      kind: "query";
      sql: QueryUnit["sql"];
      params: QueryUnit["params"];
      sourcemaps: QueryUnit["sourcemaps"];
    }
  | { kind: "skip" }
  | { kind: "invalid"; message: string; node: TSESTree.Expression };

type Original = QuerySourceMapEntry["original"];

type TemplateDraft = {
  sql: string;
  index: number;
  params: ParameterTypeFacts[];
  sourcemaps: QuerySourceMapEntry[];
};

type StoppedQuery = Exclude<SourceQuery, { kind: "query" }>;

interface AddParameterOptions {
  readonly original: Original;
  readonly parameter: Parameter;
}

export class TemplateQueryBuilder {
  private readonly draft: TemplateDraft = { sql: "", index: 0, params: [], sourcemaps: [] };

  constructor(
    private readonly quasi: TSESTree.TemplateLiteral,
    private readonly context: SourceContext,
  ) {}

  build(): SourceQuery {
    for (const [position, element] of this.quasi.quasis.entries()) {
      this.draft.sql += element.value.raw;

      if (element.tail) {
        break;
      }

      const stopped = this.addExpression(this.quasi.expressions[position]);

      if (stopped !== null) {
        return stopped;
      }
    }

    const { sql, params, sourcemaps } = this.draft;
    return { kind: "query", sql, params, sourcemaps };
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

    const expressionContext = facts.contexts.buildExpressionContext(expression, this.draft.sql);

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
    const first = this.draft.index + 1;
    const { text, nextIndex } = new PluginPlaceholderScanner(sql).replace(this.draft.index);

    const params = values.flatMap((value, offset) => {
      const nullable = facts?.resolveNullable(facts.createRef(value)) ?? "unknown";
      return [{ index: first + offset, nullable }];
    });

    this.draft.params.push(...params);
    this.draft.index = nextIndex;
    this.addText(original, text);
  }

  private addParameter({ original, parameter }: AddParameterOptions) {
    const { strategy, nullable } = parameter;

    if (strategy?.kind === "literal") {
      const { value, cast } = strategy;
      return this.addText(original, cast === "text" ? quoteLiteral(value) : value);
    }

    this.draft.index += 1;
    const { index } = this.draft;

    if (strategy?.kind === "one-of") {
      const { values, isList } = strategy;
      this.draft.params.push({ index, nullable, values: { oneOf: values, isList } });
      return this.addText(original, `$${index}`);
    }

    this.draft.params.push({ index, nullable });
    this.addText(original, strategy === null ? `$${index}` : `$${index}::${strategy.cast}`);
  }

  private addText(original: Original, text: string) {
    const { draft } = this;
    const generated = { start: draft.sql.length, end: draft.sql.length + text.length, text };
    draft.sourcemaps.push({ original, generated });
    draft.sql += text;
  }
}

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
