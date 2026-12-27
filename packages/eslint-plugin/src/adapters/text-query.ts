import type { QuerySourceMapEntry } from "@ts-safeql/engine";
import type { TextQuery } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { VersionDraft, type Original } from "./query-draft";
import type { SourceQuery } from "./source-ts";
import { SqlTextScanner, type SqlTextPart } from "./sql-text";
import type { Parameter, TsTypeFactsResolver } from "./typefacts-ts";

type SourceSpan = QuerySourceMapEntry["generated"];

interface TextQueryContext {
  readonly facts: TsTypeFactsResolver;
  readonly sourceCode: Readonly<TSESLint.SourceCode>;
}

interface BuildQueryOptions {
  readonly text: string;
  readonly parts: readonly SqlTextPart[];
  readonly parameters: readonly Parameter[];
  readonly isWrittenHere: boolean;
}

export class TextQueryBuilder {
  constructor(
    private readonly call: TSESTree.Node,
    private readonly query: TextQuery,
    private readonly context: TextQueryContext,
  ) {}

  build(): SourceQuery {
    const { node, values } = this.query;
    const text = this.context.facts.contexts.types.getStaticValue(node);

    if (typeof text !== "string") {
      return { kind: "skip" };
    }

    const scanner = new SqlTextScanner(text);

    if (scanner.hasSeveralStatements()) {
      return { kind: "skip" };
    }

    const parts = scanner.splitAtParameters();
    const expected = Math.max(...parts.map(({ parameter }) => parameter));

    if (values !== undefined && values.length !== expected) {
      const message = `Number of values (${values.length}) does not match the query's parameters (${expected})`;
      return { kind: "invalid", message, node };
    }

    const parameters = (values ?? []).map((value) => this.resolveParameter(value));
    const isWrittenHere = this.context.sourceCode.getText(node).slice(1, -1) === text;
    return this.buildQuery({ text, parts, parameters, isWrittenHere });
  }

  private buildQuery(options: BuildQueryOptions): SourceQuery {
    const { text, parts, parameters, isWrittenHere } = options;
    const { call, query } = this;
    const [start] = query.node.range;
    const draft = new VersionDraft([]);
    const sentSpans: SourceSpan[] = [];

    if (isWrittenHere) {
      draft.addSkipped(this.getOriginal([call.range[0], start + 1]));
      sentSpans.push({ start: 0, end: 0, text: "" });
    }

    for (const { index, sql, ...part } of parts) {
      const parameter = parameters[part.parameter - 1];
      const from = start + 1 + index;
      const range: TSESTree.Range = isWrittenHere ? [from, from + sql.length] : query.node.range;

      if (parameter === undefined && isWrittenHere) {
        draft.addSource(sql);
        continue;
      }

      const original = this.getOriginal(range);
      sentSpans.push({ start: index, end: index + sql.length, text: sql });

      draft.addFragment(
        parameter === undefined
          ? { original, sql, parameters: [] }
          : { original, sql: "$N", parameters: [parameter] },
      );
    }

    const version = draft.build(true);

    const sent = {
      sql: text,
      params: parameters.map(({ nullable, source }, at) => ({ index: at + 1, nullable, source })),
      sourcemaps: version.sourcemaps.map((entry, at) => ({ ...entry, generated: sentSpans[at] })),
    };

    const versions = [parameters.length === 0 ? version : { ...version, sent }];
    return { kind: "query", versions, hasEveryVersion: true };
  }

  private resolveParameter(value: TSESTree.Expression): Parameter {
    const { facts } = this.context;
    const ref = facts.createRef(value);
    const parameter = facts.resolveParameter(ref, { isPresent: true });
    const isUnknown = /^(any|unknown)(\[\])*$/.test(facts.contexts.types.getTypeText(value));

    return isUnknown || "error" in parameter
      ? { strategy: null, ...facts.resolveFacts(ref) }
      : parameter;
  }

  private getOriginal([start, end]: TSESTree.Range): Original {
    const [callStart] = this.call.range;
    const text = this.context.sourceCode.text.slice(start, end);
    return { start: start - callStart, end: end - callStart, text };
  }
}
