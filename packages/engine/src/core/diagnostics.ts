import type { InsertStmt, Node, ParseResult, SelectStmt } from "@pgsql/types";
import {
  type CatalogRelation,
  type CatalogRelationColumn,
  type CatalogSnapshotAccessor,
} from "./catalog";
import { ast } from "./ast";
import { InsertStatementAccessor } from "./writes";
import type { Column } from "../render/render";

interface StatementDiagnosticBuilderOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly sql: string;
  readonly tree: ParseResult;
}

export type DiagnosticCode = "postgres-error" | "duplicate-columns" | "internal";

export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly position: number | null;
  readonly hint: string | null;
}

export class StatementDiagnosticBuilder {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly sql: string;
  private readonly tree: ParseResult;

  constructor({ catalog, sql, tree }: StatementDiagnosticBuilderOptions) {
    this.catalog = catalog;
    this.sql = sql;
    this.tree = tree;
  }

  listDiagnostics(columns: readonly Column[] | null): readonly Diagnostic[] {
    return [
      ...this.checkMissingRequiredColumns(),
      ...(columns === null ? [] : this.checkDuplicateColumns(columns)),
    ];
  }

  private checkMissingRequiredColumns(): Diagnostic[] {
    const inserts = listInserts(this.tree).flatMap((insert) => {
      return this.listMissingRequiredColumns(insert);
    });

    const missing = [...new Set(inserts)];

    if (missing.length === 0) {
      return [];
    }

    const [first] = this.tree.stmts ?? [];
    const location = first?.stmt_location;
    const message = formatMissingColumnsMessage(missing);
    return [{ code: "postgres-error", message, position: toOneBased(location), hint: null }];
  }

  private listMissingRequiredColumns(insert: InsertStmt): readonly CatalogRelationColumn[] {
    const relation = this.findInsertTarget(insert);

    if (relation === null) {
      return [];
    }

    const targets = listTargetNames(relation, insert);

    const defaulted = new Set(
      this.listDefaultedColumns(targets, new InsertStatementAccessor(insert)),
    );

    return relation.columns.filter((column) => {
      return (
        (defaulted.has(column.name) || !targets.includes(column.name)) &&
        this.isRequired(relation, column)
      );
    });
  }

  private findInsertTarget(insert: InsertStmt): CatalogRelation | null {
    const relation = this.catalog.findRangeRelation(insert.relation);
    const insertable = relation !== null && INSERTABLE_KINDS.has(relation.kind);
    return insertable && !relation.insteadOf.includes("insert") ? relation : null;
  }

  private resolveCompositeWidth(row: Node | undefined): number | null {
    const fields = ast.unwrap(row, "RowExpr")?.args;

    if (fields !== undefined) {
      return this.resolveRowWidth(fields);
    }

    const cast = ast.unwrap(row, "TypeCast");

    if (cast === undefined) {
      return null;
    }

    const type = this.catalog.findNamedType(ast.listNames(cast.typeName?.names));

    const relation =
      type === undefined ? undefined : this.catalog.snapshot.relations.get(type.relation);

    if (relation === undefined) {
      return this.resolveCompositeWidth(cast.arg);
    }

    return relation.columns.length;
  }

  private resolveExpandedWidth(item: Node | undefined): number | null {
    const { arg, indirection: steps = [] } = ast.unwrap(item, "A_Indirection") ?? {};

    if (ast.isStar(steps.at(-1))) {
      return steps.length === 1 ? this.resolveCompositeWidth(arg) : null;
    }

    return ast.hasStar(ast.unwrap(item, "ColumnRef")) ? null : 1;
  }

  private resolveRowWidth(items: readonly (Node | undefined)[]): number | null {
    const widths = items.map((item) => this.resolveExpandedWidth(item));

    if (!widths.every((width) => width !== null)) {
      return null;
    }

    return widths.reduce((sum, width) => sum + width, 0);
  }

  private resolveSelectWidth(body: SelectStmt | undefined): number | null {
    if (ast.isSetOperation(body)) {
      return this.resolveSelectWidth(body?.larg);
    }

    const [firstRow] = body?.valuesLists ?? [];
    const targets = body?.targetList ?? [];

    return this.resolveRowWidth(
      ast.unwrap(firstRow, "List")?.items ??
        targets.map((target) => ast.unwrap(target, "ResTarget")?.val),
    );
  }

  private listRowDefaults(targets: readonly string[], items: readonly Node[]): string[] {
    const defaults: string[] = [];
    let position = 0;

    for (const item of items) {
      if (ast.unwrap(item, "SetToDefault") !== undefined) {
        defaults.push(targets[position]);
        position += 1;
        continue;
      }

      const width = this.resolveExpandedWidth(item);

      if (width === null) {
        return defaults;
      }

      position += width;
    }

    return [...defaults, ...targets.slice(position)];
  }

  private listDefaultedColumns(
    targets: readonly string[],
    { select, valuesRows }: InsertStatementAccessor,
  ): readonly string[] {
    if (select === undefined) {
      return targets;
    }

    if (select.valuesLists === undefined) {
      const width = this.resolveSelectWidth(select);
      return width === null ? [] : targets.slice(width);
    }

    return valuesRows.flatMap((items) => this.listRowDefaults(targets, items));
  }

  private isRequired(relation: CatalogRelation, column: CatalogRelationColumn): boolean {
    const domains = this.catalog.listDomainChain(column.typeOid);
    const generated = column.identity !== "" || column.generated !== "";

    const domainDefault =
      column.default === "none" && domains.some((domain) => domain.domainHasDefault);

    if (column.default === "expression" || generated || domainDefault) {
      return false;
    }

    const tableRequires = isConstrained(column.notNull) && !relation.beforeInsertRowTrigger;
    return tableRequires || domains.some((domain) => domain.domainNotNull);
  }

  private checkDuplicateColumns(columns: readonly Column[]): Diagnostic[] {
    const duplicates = columns.filter(
      (column) => columns.filter((other) => other.name === column.name).length > 1,
    );

    if (duplicates.length === 0) {
      return [];
    }

    const [first] = duplicates;
    const names = duplicates.map((column) => this.formatSourceName(column)).join(", ");

    return buildDiagnostic(
      "duplicate-columns",
      this.findColumnPosition(first.name),
      `Duplicate columns: ${names}`,
    );
  }

  private findColumnPosition(name: string): number {
    const [, body] = ast.getFirstStatement(this.tree);
    const [target] = ast.getTargetList(body) ?? [];
    const start = countCharacters(this.sql, ast.unwrap(target, "ResTarget")?.location ?? 0);
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const written = this.sql.slice(start).search(new RegExp(`\\b${escaped}\\b`, "i"));

    if (written !== -1) {
      return start + written + 1;
    }

    const keywords = [...this.sql.slice(0, start).matchAll(/\b(?:select|returning)\b/gi)];
    return (keywords.at(-1)?.index ?? 0) + 1;
  }

  private formatSourceName(column: Column): string {
    const stored = this.catalog.findStoredColumn(column.origin);

    if (stored === null) {
      return column.name;
    }

    const qualified = `${stored.relation.name}.${stored.column.name}`;
    return stored.column.name === column.name ? qualified : `${qualified} (alias: ${column.name})`;
  }
}

export interface DatabaseError {
  readonly code: string | null;
  readonly message: string;
  readonly position: number | null;
  readonly hint: string | null;
}

export function buildPostgresError(error: DatabaseError): Diagnostic {
  const { message, position, hint } = error;
  return { code: "postgres-error", message, position, hint };
}

export function buildInternalError(message: string): Diagnostic {
  return { code: "internal", message, position: null, hint: null };
}

const INSERTABLE_KINDS: ReadonlySet<CatalogRelation["kind"]> = new Set(["table", "partitioned"]);

function listTargetNames(relation: CatalogRelation, insert: InsertStmt): string[] {
  const listed = insert.cols;

  if (listed === undefined) {
    return relation.columns.map((column) => column.name);
  }

  return listed.flatMap((target) => {
    const name = ast.unwrap(target, "ResTarget")?.name;
    return typeof name === "string" ? [name] : [];
  });
}

function isConstrained(notNull: CatalogRelationColumn["notNull"]): boolean {
  switch (notNull) {
    case "enforced":
    case "not-valid":
      return true;
    case "checked":
    case "none":
      return false;
  }
}

function toOneBased(location: number | undefined): number {
  return (typeof location === "number" ? location : 0) + 1;
}

function listInserts(tree: ParseResult): readonly InsertStmt[] {
  const [kind, body] = ast.getFirstStatement(tree);

  const nested = ast.collectNodes(body.withClause, "InsertStmt");
  return kind === "insert" ? [body, ...nested] : nested;
}

function formatMissingColumnsMessage(missing: readonly CatalogRelationColumn[]): string {
  const names = missing.map((column) => `"${column.name}"`).join(", ");

  if (missing.length === 1) {
    return `null value in column ${names} violates not-null constraint\nHint: Column ${names} is not nullable and has no default value.`;
  }

  return `null value in columns ${names} violates not-null constraint\nHint: Columns ${names} are not nullable and have no default value.`;
}

function countCharacters(sql: string, bytes: number): number {
  const encoded = new TextEncoder().encode(sql);
  return new TextDecoder().decode(encoded.subarray(0, bytes)).length;
}

function buildDiagnostic(code: DiagnosticCode, position: number, ...lines: string[]): Diagnostic[] {
  return [{ code, message: lines.join("\n"), position, hint: null }];
}
