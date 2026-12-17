import type { ParseResult } from "@pgsql/types";
import { ast } from "./ast";
import { isArrayType, type CatalogSnapshotAccessor, type CatalogType } from "./catalog";
import { buildPostgresError, countCharacters, type Diagnostic } from "./diagnostics";
import { quoteLiteral, quoteIdentifier } from "./sql-text";
import type { HostReplies, HostRequest, Oid, ParameterValues, QueryUnit } from "./types";

interface ParameterValueCheckerOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly unit: QueryUnit;
  readonly tree: ParseResult;
  readonly types: readonly Oid[];
}

interface CheckedParameter {
  readonly index: number;
  readonly type: CatalogType;
  readonly values: ParameterValues;
}

export class ParameterValueChecker {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly sql: string;
  private readonly tree: ParseResult;
  private readonly checked: readonly CheckedParameter[];

  constructor({ catalog, unit, tree, types }: ParameterValueCheckerOptions) {
    this.catalog = catalog;
    this.sql = unit.sql;
    this.tree = tree;

    this.checked = unit.params.flatMap(({ index, values }) => {
      const type = catalog.findResultType(types[index - 1]);
      return type === null || values === undefined ? [] : [{ index, type, values }];
    });
  }

  listRequests(): HostRequest[] {
    return this.checked.flatMap((parameter) => this.buildRequest(parameter) ?? []);
  }

  listDiagnostics(replies: HostReplies): Diagnostic[] {
    return this.checked.flatMap((parameter) => {
      const { index, type, values } = parameter;
      const position = this.findPosition(index);

      if (values.isList && this.findValueType(parameter) === null) {
        const name = this.catalog.toTypeName(type);
        const message = `the value is an array, but PostgreSQL expects type ${name} here`;
        return [buildPostgresError({ code: null, message, position, hint: null })];
      }

      const request = this.buildRequest(parameter);
      const reply = request === null ? undefined : replies.get(request.id);
      return reply?.kind === "error" ? [buildPostgresError({ ...reply.error, position })] : [];
    });
  }

  private buildRequest(parameter: CheckedParameter): HostRequest | null {
    const type = this.findValueType(parameter);

    if (type === null || this.catalog.findBaseType(type).category === STRING_CATEGORY) {
      return null;
    }

    const name = [type.schema, type.name].map(quoteIdentifier).join(".");
    const rows = parameter.values.oneOf.map((value) => `(${quoteLiteral(value)}::${name})`);
    const sql = `VALUES ${rows.join(", ")}`;
    return { id: `values:${sql}`, sql };
  }

  private findValueType({ type, values }: CheckedParameter): CatalogType | null {
    if (!values.isList) {
      return type;
    }

    const base = this.catalog.findBaseType(type);
    return isArrayType(base) ? this.catalog.findElementType(base) : null;
  }

  private findPosition(index: number): number | null {
    const used = ast.collectNodes(this.tree, "ParamRef").find(({ number }) => number === index);
    return used === undefined ? null : countCharacters(this.sql, used.location ?? 0) + 1;
  }
}

const STRING_CATEGORY = "S";
