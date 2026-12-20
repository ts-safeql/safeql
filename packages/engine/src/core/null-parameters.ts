import type { ParseResult } from "@pgsql/types";
import { ast, type Query } from "./ast";
import type { CatalogSnapshotAccessor } from "./catalog";
import { countCharacters, isConstrained, type Diagnostic } from "./diagnostics";
import type { ParameterTypeFacts, StatementKind, TypeScriptNullable } from "./types";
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

    if (this.canSkipEveryRow(kind, body)) {
      return [];
    }

    const refusals = listNullRefusals({ catalog: this.catalog, kind, body }).filter((refusal) => {
      const nullable = this.findNullable(refusal.param.number);
      return nullable === "yes" && this.hasNotNullConstraint(refusal);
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

  private canSkipEveryRow(kind: StatementKind, body: Query): boolean {
    const choosing = [body.whereClause, body.fromClause, body.withClause];
    const params = ast.collectNodes(choosing, "ParamRef");
    return kind === "update" && params.some(({ number }) => this.findNullable(number) !== "no");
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
