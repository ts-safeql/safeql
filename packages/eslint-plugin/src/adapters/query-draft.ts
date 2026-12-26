import type { ParameterTypeFacts, QuerySourceMapEntry, QueryUnit } from "@ts-safeql/engine";
import { quoteLiteral } from "@ts-safeql/plugin-utils";
import type { Conditions } from "./conditions";
import { SqlTextScanner } from "./sql-text";
import type { Parameter, ParameterFacts } from "./typefacts-ts";

export interface QueryVersion {
  readonly conditions: Conditions;
  readonly sql: QueryUnit["sql"];
  readonly params: QueryUnit["params"];
  readonly sourcemaps: QueryUnit["sourcemaps"];
  readonly sent: QueryUnit["sent"];
}

export type Original = QuerySourceMapEntry["original"];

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

export class VersionDraft {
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

export class QueryDraft {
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

    this.addMapped(original, text);
  }

  addMapped(original: Original, text: string) {
    const generated = { start: this.sql.length, end: this.sql.length + text.length, text };
    this.sourcemaps.push({ original, generated });
    this.sql += text;
  }

  addParameter({ strategy, isBound = false, ...facts }: Parameter): string {
    switch (strategy?.kind) {
      case "literal": {
        const { value, cast } = strategy;

        if (isBound && (this.purpose === "sent" || cast !== "text")) {
          return this.addCast(cast, facts);
        }

        if (cast === "text") {
          return quoteLiteral(value);
        }

        if (this.purpose === "sent") {
          return this.addPlaceholder({ ...facts, cast: findSentCast(cast) });
        }

        return value.startsWith("-") ? `(${value})` : value;
      }
      case "one-of": {
        const values = { oneOf: strategy.values, isList: strategy.isList };
        return this.addPlaceholder({ ...facts, values });
      }
      case "cast":
        return this.addCast(strategy.cast, facts);
      case undefined:
        return this.addPlaceholder(facts);
    }
  }

  private addCast(type: string, facts: ParameterFacts): string {
    const cast = this.purpose === "checked" ? type : findSentCast(type);
    const string = /^text(\[\])*$/.test(type) ? { isList: type !== "text" } : undefined;
    return this.addPlaceholder({ ...facts, string, cast });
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

export const UNTYPED_PARAMETER = { strategy: null, nullable: "unknown" } as const;
