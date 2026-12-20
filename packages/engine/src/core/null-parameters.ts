import type { ParseResult } from "@pgsql/types";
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

    return listNullRefusals({ catalog: this.catalog, kind, body }).flatMap((refusal) => {
      const { param } = refusal;
      const message = this.formatMessage(refusal);
      const nullable = this.params.find(({ index }) => index === param.number)?.nullable;

      if (message === null || nullable !== "yes") {
        return [];
      }

      const position = countCharacters(this.sql, param.location ?? 0) + 1;

      const hint =
        "PostgreSQL prepares this statement but refuses it when this value is null (23502).";

      return [{ code: "postgres-error", message, position, hint }];
    });
  }

  private formatMessage({ relation, column }: NullRefusal): string | null {
    const type = this.catalog.snapshot.types.get(column.typeOid);
    const domains = this.catalog.listDomainChain(column.typeOid);

    if (type !== undefined && domains.some((domain) => domain.domainNotNull)) {
      return `domain ${this.catalog.toTypeName(type)} does not allow null values`;
    }

    if (isConstrained(column.notNull)) {
      return `null value in column "${column.name}" of relation "${relation.name}" violates not-null constraint`;
    }

    return null;
  }
}
