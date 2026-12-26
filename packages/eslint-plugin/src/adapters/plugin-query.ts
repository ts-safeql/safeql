import {
  countStatements,
  findParameters,
  type Parameter as Placeholder,
  ParseError,
} from "@ts-safeql/parser/tokens";
import type { ResolvedQuery } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { QueryDraft, UNTYPED_PARAMETER, type Original, type QueryVersion } from "./query-draft";
import type { SourceQuery } from "./source-ts";
import type { Parameter, TsTypeFactsResolver } from "./typefacts-ts";

type Growth = Readonly<{ after: number; length: number }>;

interface PluginQueryContext {
  readonly facts: TsTypeFactsResolver;
  readonly sourceCode: Readonly<TSESLint.SourceCode>;
}

interface BuildDraftOptions {
  readonly purpose: "checked" | "sent";
  readonly placeholders: readonly Placeholder[];
  readonly parameters: readonly Parameter[];
}

export class PluginQueryBuilder {
  constructor(
    private readonly node: TSESTree.Node,
    private readonly query: ResolvedQuery,
    private readonly context: PluginQueryContext,
  ) {}

  build(): SourceQuery {
    const { facts } = this.context;
    const { text: sql, sourcemaps, values } = this.query;
    const placeholders = values === undefined ? null : readPlaceholders(sql);

    if (values === undefined || placeholders === null) {
      return toSourceQuery({ sql, params: [], sourcemaps, sent: undefined });
    }

    if (values.length === 0 && countStatements(sql) > 1) {
      return { kind: "skip" };
    }

    const highest = Math.max(0, ...placeholders.map(({ number }) => number));

    if (highest !== values.length) {
      const message = `Expected ${highest} values for the query's parameters, got ${values.length}`;
      return { kind: "invalid", message, node: this.node };
    }

    const used = new Set(placeholders.map(({ number }) => number));
    const unused = values.findIndex((_, index) => !used.has(index + 1));

    if (unused !== -1) {
      const message = `The query never uses $${unused + 1}, so PostgreSQL cannot tell its type`;
      return { kind: "invalid", message, node: values[unused] };
    }

    const parameters: Parameter[] = [];

    for (const value of values) {
      const parameter = facts.resolveDriverParameter(facts.createRef(value));

      if ("error" in parameter) {
        return { kind: "invalid", message: parameter.error, node: value };
      }

      parameters.push(parameter);
    }

    const checked = this.buildDraft({ purpose: "checked", placeholders, parameters });
    const sent = this.buildDraft({ purpose: "sent", placeholders, parameters });

    return toSourceQuery({ ...checked, sent: sent.sql === checked.sql ? undefined : sent });
  }

  private buildDraft({ purpose, placeholders, parameters }: BuildDraftOptions) {
    const { text } = this.query;
    const draft = new QueryDraft(purpose);
    const fragments = new Map<number, string>();
    const growths: Growth[] = [];
    let cursor = 0;

    for (const placeholder of placeholders) {
      const { number, start, end } = placeholder;
      const parameter = parameters.at(number - 1) ?? UNTYPED_PARAMETER;
      const fragment = fragments.get(number) ?? draft.addParameter(parameter);

      fragments.set(number, fragment);
      draft.addSource(text.slice(cursor, start));

      if (this.isMapped(placeholder)) {
        draft.addSource(fragment);
      } else {
        draft.addMapped(this.findOriginal(placeholder), fragment);
      }

      growths.push({ after: end, length: fragment.length - (end - start) });
      cursor = end;
    }

    draft.addSource(text.slice(cursor));
    const { sql, params, sourcemaps } = draft.build();

    const moved = this.query.sourcemaps.map(({ original, generated }) => {
      const start = generated.start + getGrowth(growths, generated.start);
      const end = generated.end + getGrowth(growths, generated.end);
      return { original, generated: { start, end, text: sql.slice(start, end) } };
    });

    const ordered = [...moved, ...sourcemaps].sort((first, second) => {
      return first.generated.start - second.generated.start;
    });

    return { sql, params, sourcemaps: ordered };
  }

  private isMapped({ start, end }: Placeholder): boolean {
    return this.query.sourcemaps.some(({ generated }) => {
      return start >= generated.start && end <= generated.end;
    });
  }

  private findOriginal(placeholder: Placeholder): Original {
    const shift = this.query.sourcemaps
      .filter(({ generated }) => generated.end <= placeholder.start)
      .reduce((sum, { original, generated }) => {
        return sum + original.text.length - generated.text.length;
      }, POSTGRES_FIRST_POSITION);

    const start = placeholder.start + shift;
    const end = placeholder.end + shift;
    const [nodeStart] = this.node.range;
    const text = this.context.sourceCode.text.slice(nodeStart + start, nodeStart + end);
    return { start, end, text };
  }
}

const POSTGRES_FIRST_POSITION = 1;

function getGrowth(growths: readonly Growth[], index: number): number {
  return growths.filter(({ after }) => after <= index).reduce((sum, { length }) => sum + length, 0);
}

function readPlaceholders(sql: string): readonly Placeholder[] | null {
  try {
    return findParameters(sql).filter(({ number }) => number > 0);
  } catch (error) {
    if (error instanceof ParseError) {
      return null;
    }

    throw error;
  }
}

function toSourceQuery(query: Omit<QueryVersion, "conditions">): SourceQuery {
  return { kind: "query", versions: [{ conditions: [], ...query }], hasEveryVersion: true };
}
