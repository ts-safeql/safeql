import type { TextQuery } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { VersionDraft, type Original } from "./query-draft";
import type { SourceQuery } from "./source-ts";
import { SqlTextScanner, type SqlTextPart } from "./sql-text";
import type { Parameter, TsTypeFactsResolver } from "./typefacts-ts";

interface TextQueryContext {
  readonly facts: TsTypeFactsResolver;
  readonly sourceCode: Readonly<TSESLint.SourceCode>;
}

interface BuildQueryOptions {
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
    return this.buildQuery({ parts, parameters, isWrittenHere });
  }

  private buildQuery({ parts, parameters, isWrittenHere }: BuildQueryOptions): SourceQuery {
    const { call, query } = this;
    const [start] = query.node.range;
    const draft = new VersionDraft([]);

    if (isWrittenHere) {
      draft.addSkipped(this.getOriginal([call.range[0], start + 1]));
    }

    for (const { index, sql, ...part } of parts) {
      const parameter = parameters[part.parameter - 1];
      const from = start + 1 + index;
      const range: TSESTree.Range = isWrittenHere ? [from, from + sql.length] : query.node.range;

      if (parameter !== undefined) {
        const original = this.getOriginal(range);
        draft.addFragment({ original, sql: "$N", parameters: [parameter] });
      } else if (isWrittenHere) {
        draft.addSource(sql);
      } else {
        draft.addFragment({ original: this.getOriginal(range), sql, parameters: [] });
      }
    }

    return { kind: "query", versions: [draft.build(false)], hasEveryVersion: true };
  }

  private resolveParameter(value: TSESTree.Expression): Parameter {
    const { facts } = this.context;
    const ref = facts.createRef(value);
    const parameter = facts.resolveParameter(ref, { isPresent: false });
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
