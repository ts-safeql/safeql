import type { InsertStmt, Node, ResTarget, SelectStmt } from "@pgsql/types";
import type { CatalogRelation, CatalogRelationColumn, CatalogSnapshotAccessor } from "./catalog";
import { ast, type Query } from "./ast";
import type { StatementKind } from "./types";

type InsertedName = string | null | undefined;

export class InsertStatementAccessor {
  readonly select: SelectStmt | undefined;
  readonly valuesRows: readonly (readonly Node[])[];
  private readonly listedNames: readonly InsertedName[] | null;

  constructor(insert: InsertStmt | undefined) {
    const listed = (insert?.cols ?? []).map((target) => ast.unwrap(target, "ResTarget"));
    this.select = ast.unwrap(insert?.selectStmt, "SelectStmt");

    this.valuesRows = (this.select?.valuesLists ?? []).map((row) => {
      return ast.unwrap(row, "List")?.items ?? [];
    });

    this.listedNames = listed.length === 0 ? null : listed.map(toInsertedName);
  }

  listInsertedNames(columns: readonly CatalogRelationColumn[]): readonly InsertedName[] {
    return this.listedNames ?? columns.map((column) => column.name);
  }
}

export type ColumnWrite = "none" | "row" | "value";

export type Writes = (name: string) => ColumnWrite;

interface BuildStatementWritesOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly kind: StatementKind;
  readonly body: Query;
}

export function buildStatementWrites({ catalog, kind, body }: BuildStatementWritesOptions): Writes {
  const conflict = body.onConflictClause;
  const action: string | undefined = conflict?.action;
  const merges = body.mergeWhenClauses !== undefined;

  if (kind === "update" && !merges) {
    const updated = catalog.listWrittenRelations(body.relation, body.relation?.inh === true);
    return buildUpdateWrites(updated, body.targetList);
  }

  if (kind !== "insert" || action === "ONCONFLICT_SELECT") {
    return () => "none";
  }

  const inserted = buildInsertWrites(catalog, body);

  if (conflict === undefined || action !== "ONCONFLICT_UPDATE") {
    return inserted;
  }

  const targets = conflict.targetList;
  const partitioned = catalog.findRangeRelation(body.relation)?.kind === "partitioned";
  const relations = catalog.listWrittenRelations(body.relation, partitioned);
  const updated = buildUpdateWrites(relations, targets);
  const copied = listExcludedCopies(targets);

  return (name) => {
    return updated(name) === "value" || copied.includes(name) ? inserted(name) : "row";
  };
}

function buildUpdateWrites(
  relations: readonly CatalogRelation[],
  targets: readonly Node[] | undefined,
): Writes {
  const replaced = relations.some((relation) => relation.beforeUpdateRowTrigger);
  return replaced ? () => "row" : buildSetWrites(targets);
}

function buildSetWrites(targets: readonly Node[] | undefined): Writes {
  const sets = (targets ?? []).map((target) => ast.unwrap(target, "ResTarget"));
  const plain = sets.filter((set) => set?.indirection === undefined);
  const coerced = plain.filter((set) => isCoercedToColumn(set?.val));
  return (name) => (coerced.some((set) => set?.name === name) ? "value" : "row");
}

function listExcludedCopies(targets: readonly Node[] | undefined): readonly InsertedName[] {
  const sets = (targets ?? []).map((target) => ast.unwrap(target, "ResTarget"));
  return sets.filter(isExcludedCopy).map((set) => set?.name);
}

function isExcludedCopy(set: ResTarget | undefined): boolean {
  const fields = ast.unwrap(set?.val, "ColumnRef")?.fields;
  const [table, column, ...rest] = ast.listNames(fields);
  const isPlain = set?.indirection === undefined && rest.length === 0;
  return isPlain && table === "excluded" && column === set?.name;
}

function buildInsertWrites(catalog: CatalogSnapshotAccessor, insert: Query): Writes {
  const relation = catalog.findRangeRelation(insert.relation);
  const columns = relation?.columns ?? [];
  const statement = new InsertStatementAccessor(insert);
  const names = statement.listInsertedNames(columns);

  if (names.includes(null) || relation?.beforeInsertRowTrigger === true) {
    return () => "row";
  }

  const { select, valuesRows: rows } = statement;

  return (name) => {
    const index = names.indexOf(name);
    const defaulted = columns.find((column) => column.name === name)?.default !== "expression";

    if (index < 0 || select === undefined) {
      return defaulted ? "value" : "row";
    }

    const width = names.length;
    const canFit = (row: readonly Node[]) => canFitColumn({ row, width, index, defaulted });
    return rows.length > 0 && rows.every(canFit) ? "value" : "row";
  };
}

interface CanFitColumnOptions {
  readonly row: readonly Node[];
  readonly width: number;
  readonly index: number;
  readonly defaulted: boolean;
}

function canFitColumn({ row, width, index, defaulted }: CanFitColumnOptions): boolean {
  const item = row[index];

  if (row.length > width) {
    return false;
  }

  if (index >= row.length) {
    return defaulted;
  }

  return ast.unwrap(item, "SetToDefault") === undefined ? isCoercedToColumn(item) : defaulted;
}

function isCoercedToColumn(node: Node | undefined): boolean {
  const [key, body] = ast.getEntry(node);

  if (key === "TypeCast") {
    return isCoercedToColumn(body.arg);
  }

  return COERCING_NODES.has(key ?? "");
}

const COERCING_NODES = new Set(["A_Const", "ParamRef", "A_ArrayExpr"]);

function toInsertedName(target: ResTarget | undefined): InsertedName {
  return target?.indirection === undefined ? target?.name : null;
}
