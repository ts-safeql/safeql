import type { ParamRef, ParseResult } from "@pgsql/types";
import { ast } from "./ast";
import type { CatalogSnapshotAccessor } from "./catalog";
import { countCharacters, isConstrained, type Diagnostic } from "./diagnostics";
import type { ParameterTypeFacts } from "./types";
import { listNullRefusals, type NullRefusal } from "./writes";

interface NullParameterCheckerOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly sql: string;
  readonly tree: ParseResult;
  readonly params: readonly ParameterTypeFacts[];
}

export class NullParameterChecker {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly sql: string;
  private readonly tree: ParseResult;
  private readonly params: readonly ParameterTypeFacts[];

  constructor({ catalog, sql, tree, params }: NullParameterCheckerOptions) {
    this.catalog = catalog;
    this.sql = sql;
    this.tree = tree;
    this.params = params;
  }

  listDiagnostics(): Diagnostic[] {
    const [kind, body] = ast.getFirstStatement(this.tree);

    const refusals = listNullRefusals({ catalog: this.catalog, kind, body }).filter((refusal) => {
      const nullable = this.findFacts(refusal.param)?.nullable;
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
    const source = this.findFacts(param)?.source;

    return guards.some((guard) => {
      const isSameSource = source !== undefined && this.findFacts(guard)?.source === source;
      return guard.number === param.number || isSameSource;
    });
  }

  private findFacts({ number }: ParamRef): ParameterTypeFacts | undefined {
    return this.params.find((param) => param.index === number);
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
