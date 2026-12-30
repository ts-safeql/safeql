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
  readonly choices?: readonly string[];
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

type SentPurpose = "sent" | "sent-without-types";

export class VersionDraft {
  private readonly checked = new QueryDraft("checked");
  private readonly sent: QueryDraft;

  constructor(
    readonly conditions: Conditions,
    private readonly purpose: SentPurpose = "sent",
  ) {
    this.sent = new QueryDraft(purpose);
  }

  get sql(): string {
    return this.checked.sql;
  }

  createFork(conditions: Conditions): VersionDraft {
    const fork = new VersionDraft(conditions, this.purpose);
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
  private readonly placeholders = new Map<Parameter, string>();
  private readonly sourcemaps: QuerySourceMapEntry[] = [];

  constructor(private readonly purpose: "checked" | SentPurpose) {}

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
      const parameter = parameters.at(position) ?? createUntypedParameter();
      const placeholder = this.placeholders.get(parameter) ?? this.addParameter(parameter);
      this.placeholders.set(parameter, placeholder);
      return placeholder;
    });

    const generated = { start: this.sql.length, end: this.sql.length + text.length, text };
    this.sourcemaps.push({ original, generated });
    this.sql += text;
  }

  private addParameter({ strategy, ...facts }: Parameter): string {
    if (this.purpose === "sent-without-types") {
      return this.addPlaceholder(facts);
    }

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
    const index = this.params.length + 1;
    this.params.push({ index, ...facts });
    return cast === undefined ? `$${index}` : `$${index}::${cast}`;
  }
}

/** Maps SQL that isn't in the file to the code that holds it, up to the position after its last character. */
export function mapWholeQuery(sql: string, original: Original): QuerySourceMapEntry {
  return { original, generated: { start: 0, end: sql.length + 1, text: sql } };
}

function findSentCast(cast: string): string | undefined {
  return SENT_WITHOUT_TYPE.test(cast) ? undefined : cast;
}

const SENT_WITHOUT_TYPE = /^(int|text)(\[\])*$/;

export function createUntypedParameter(): Parameter {
  return { strategy: null, nullable: "unknown" };
}
