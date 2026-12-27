import type { TextQuery } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { VersionDraft, type Original } from "./query-draft";
import type { SourceQuery } from "./source-ts";
import { SqlTextScanner } from "./sql-text";
import type { TsTypeFactsResolver } from "./typefacts-ts";

interface TextQueryContext {
  readonly facts: TsTypeFactsResolver;
  readonly sourceCode: Readonly<TSESLint.SourceCode>;
}

export class TextQueryBuilder {
  constructor(
    private readonly call: TSESTree.Node,
    private readonly query: TextQuery,
    private readonly context: TextQueryContext,
  ) {}

  build(): SourceQuery {
    const { facts, sourceCode } = this.context;
    const { node } = this.query;
    const text = facts.contexts.types.getStaticValue(node);

    if (typeof text !== "string" || new SqlTextScanner(text).hasSeveralStatements()) {
      return { kind: "skip" };
    }

    const [start, end] = node.range;
    const isWrittenHere = sourceCode.text.slice(start + 1, end - 1) === text;
    const draft = new VersionDraft([]);

    if (isWrittenHere) {
      draft.addSkipped(this.getOriginal([this.call.range[0], start + 1]));
      draft.addSource(text);
    } else {
      draft.addFragment({ original: this.getOriginal(node.range), sql: text, parameters: [] });
    }

    return { kind: "query", versions: [draft.build(true)], hasEveryVersion: true };
  }

  private getOriginal([start, end]: TSESTree.Range): Original {
    const [callStart] = this.call.range;
    const text = this.context.sourceCode.text.slice(start, end);
    return { start: start - callStart, end: end - callStart, text };
  }
}
