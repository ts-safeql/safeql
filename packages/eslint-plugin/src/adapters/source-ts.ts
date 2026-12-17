import type { ParameterTypeFacts, QuerySourceMapEntry, QueryUnit } from "@ts-safeql/engine";
import { quoteLiteral, type SafeQLPlugin } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { isLastQueryContextOneOf } from "../utils/query-context";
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
  readonly following: string;
}

interface AddInListOptions {
  readonly original: Original;
  readonly comparison: string;
  readonly list: string;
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

      const following = this.quasi.quasis[position + 1].value.raw;
      const stopped = this.addExpression(this.quasi.expressions[position], following);

      if (stopped !== null) {
        return stopped;
      }
    }

    const { sql, params, sourcemaps } = this.draft;
    return { kind: "query", sql, params, sourcemaps };
  }

  private addExpression(expression: TSESTree.Expression, following: string): StoppedQuery | null {
    const original = this.getOriginal(expression);
    const fragment = this.resolvePluginFragment(expression);

    if (fragment === false) {
      return { kind: "skip" };
    }

    if (typeof fragment === "string") {
      const placeholders = new PluginPlaceholderScanner(fragment).replace(this.draft.index);
      this.draft.index = placeholders.nextIndex;
      this.addText(original, placeholders.text);
      return null;
    }

    const { facts } = this.context;
    const parameter = facts?.resolveParameter(facts.createRef(expression)) ?? UNTYPED_PARAMETER;

    if ("error" in parameter) {
      return { kind: "invalid", message: parameter.error, node: expression };
    }

    this.addParameter({ original, parameter, following });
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

  private resolvePluginFragment(expression: TSESTree.Expression): string | false | undefined {
    const { facts, plugins } = this.context;

    if (facts === null || plugins.length === 0) {
      return undefined;
    }

    const expressionContext = facts.contexts.buildExpressionContext(expression, this.draft.sql);

    for (const plugin of plugins) {
      const fragment = plugin.onExpression?.({ node: expression, context: expressionContext });

      if (fragment !== undefined) {
        return fragment;
      }
    }

    return undefined;
  }

  private addParameter({ original, parameter, following }: AddParameterOptions) {
    const { strategy, nullable } = parameter;

    if (strategy?.kind === "literal") {
      return this.addText(original, strategy.value);
    }

    const comparison = strategy?.kind === "one-of" ? this.findListComparison(following) : null;

    if (strategy?.kind === "one-of" && comparison !== null) {
      const values = strategy.values.map(quoteLiteral);
      const list = [...values, ...(nullable === "yes" ? ["NULL"] : [])].join(", ");
      return this.addInList({ original, comparison, list });
    }

    this.draft.index += 1;
    const { index } = this.draft;
    this.draft.params.push({ index, nullable });
    const text = strategy === null ? `$${index}` : `$${index}::${strategy.cast}`;
    this.addText(original, text);
  }

  private addText(original: Original, text: string) {
    const { draft } = this;
    const generated = { start: draft.sql.length, end: draft.sql.length + text.length, text };
    draft.sourcemaps.push({ original, generated, offset: 0 });
    draft.sql += text;
  }

  private addInList({ original, comparison, list }: AddInListOptions) {
    const { draft } = this;
    const kept = draft.sql.slice(0, -comparison.length);
    const operator = comparison.trimEnd() === "=" ? "IN" : "NOT IN";
    const text = `${/\s$/.test(kept) ? "" : " "}${operator} (${list})`;
    const shift = comparison.length;
    const start = kept.length + 1;

    draft.sourcemaps.push({
      original: {
        start: original.start - shift,
        end: original.end + 1 - shift,
        text: `${comparison}${original.text}`,
      },
      generated: { start, end: start + text.length - 1, text },
      offset: shift,
    });

    draft.sql = `${kept}${text}`;
  }

  private findListComparison(following: string): string | null {
    const { sql } = this.draft;
    const [, comparison = null] = sql.match(LIST_COMPARISON) ?? [];
    const isWholeOperand = !CONTINUES_OPERAND.test(following);
    return isWholeOperand && isLastQueryContextOneOf(sql, IN_LIST_CONTEXTS) ? comparison : null;
  }
}

const LIST_COMPARISON = /(?<![-+*/<>=~!@#%^&|`?:])((?:=|!=|<>)\s*)$/;

const CONTINUES_OPERAND = /^\s*(::|\[|(?!--|\/\*)[-+*/%^|&#~!@?<>=]|(collate|at|operator)\b)/i;

const UNTYPED_PARAMETER = { strategy: null, nullable: "unknown" } as const;

const IN_LIST_CONTEXTS: Parameters<typeof isLastQueryContextOneOf>[1] = [
  "SELECT",
  "ON",
  "WHERE",
  "WHEN",
  "HAVING",
  "RETURNING",
];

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
