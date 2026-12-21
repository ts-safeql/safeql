import type { ParamRef, ParseResult } from "@pgsql/types";
import { ast } from "./ast";
import type { CatalogSnapshotAccessor } from "./catalog";
import { countCharacters, isConstrained, type Diagnostic } from "./diagnostics";
import type { ParameterTypeFacts, QuerySourceMapEntry, TypeScriptNullable } from "./types";
import { listNullRefusals, type NullRefusal } from "./writes";

interface NullParameterCheckerOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly sql: string;
  readonly tree: ParseResult;
  readonly params: readonly ParameterTypeFacts[];
  readonly sourcemaps: readonly QuerySourceMapEntry[];
}

export class NullParameterChecker {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly sql: string;
  private readonly tree: ParseResult;
  private readonly params: readonly ParameterTypeFacts[];
  private readonly sourcemaps: readonly QuerySourceMapEntry[];

  constructor({ catalog, sql, tree, params, sourcemaps }: NullParameterCheckerOptions) {
    this.catalog = catalog;
    this.sql = sql;
    this.tree = tree;
    this.params = params;
    this.sourcemaps = sourcemaps;
  }

  listDiagnostics(): Diagnostic[] {
    const [kind, body] = ast.getFirstStatement(this.tree);

    const refusals = listNullRefusals({ catalog: this.catalog, kind, body }).filter((refusal) => {
      const nullable = this.findNullable(refusal.param.number);
      return nullable === "yes" && !this.isGuarded(refusal) && this.hasNotNullConstraint(refusal);
    });

    return refusals.flatMap((refusal) => {
      const { location } = refusal.param;

      if (location === undefined) {
        return [];
      }

      const message = this.formatMessage(refusal);
      const position = countCharacters(this.sql, location) + 1;

      const hint =
        "PostgreSQL prepares this statement but refuses it when this value is null (23502).";

      return [{ code: "postgres-error", message, position, hint }];
    });
  }

  private isGuarded({ param, guards }: NullRefusal): boolean {
    const written = this.findSourceText(param);

    return guards.some((guard) => {
      const text = this.findSourceText(guard);
      return guard.number === param.number || (text !== undefined && text === written);
    });
  }

  private findSourceText({ location }: ParamRef): string | undefined {
    const start = countCharacters(this.sql, location ?? 0);
    return this.sourcemaps.find(({ generated }) => generated.start === start)?.original.text;
  }

  private findNullable(index: number | undefined): TypeScriptNullable {
    return this.params.find((param) => param.index === index)?.nullable ?? "unknown";
  }

  private hasNotNullConstraint({ column }: NullRefusal): boolean {
    const domains = this.catalog.listDomainChain(column.typeOid);
    return isConstrained(column.notNull) || domains.some((domain) => domain.domainNotNull);
  }

  private formatMessage({ relation, column }: NullRefusal): string {
    const domains = this.catalog.listDomainChain(column.typeOid);
    const [type] = domains;

    if (type !== undefined && domains.some((domain) => domain.domainNotNull)) {
      return `domain ${this.catalog.toTypeName(type)} does not allow null values`;
    }

    return `null value in column "${column.name}" of relation "${relation.name}" violates not-null constraint`;
  }
}
