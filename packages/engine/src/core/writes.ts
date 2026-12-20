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

export type ColumnWrite = "none" | "row" | "value" | "non-null-value";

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
    const inherited = body.relation?.inh === true;
    const updated = catalog.listWrittenRelations(body.relation, inherited);

    return addParamProofs({
      body,
      writes: buildUpdateWrites(updated, body.targetList),
      rows: [listSetFills(body.targetList)],
      isNullRefused: (name) => isColumnNullRefused({ catalog, body, inherited, name }),
    });
  }

  if (kind !== "insert" || action === "ONCONFLICT_SELECT") {
    return () => "none";
  }

  const inserted = buildInsertWrites(catalog, body);
  const partitioned = catalog.findRangeRelation(body.relation)?.kind === "partitioned";

  if (conflict === undefined || action !== "ONCONFLICT_UPDATE") {
    return addParamProofs({
      body,
      writes: inserted,
      rows: listInsertFills(catalog, body),
      isNullRefused: (name) => isColumnNullRefused({ catalog, body, inherited: partitioned, name }),
    });
  }

  const targets = conflict.targetList;
  const relations = catalog.listWrittenRelations(body.relation, partitioned);
  const updated = buildUpdateWrites(relations, targets);
  const copied = listExcludedCopies(targets);

  return (name) => {
    return updated(name) === "value" || copied.includes(name) ? inserted(name) : "row";
  };
}

export type Unchanged = (column: CatalogRelationColumn) => boolean;

export function buildUnchangedColumns({
  catalog,
  kind,
  body,
}: BuildStatementWritesOptions): Unchanged {
  if (kind === "delete") {
    return () => true;
  }

  const relations = catalog.listWrittenRelations(body.relation, true);
  const inPlace = relations.every((relation) => PLAIN_TABLES.has(relation.kind));
  const triggered = relations.some(canTriggerChange);

  if (kind !== "update" || !inPlace || triggered) {
    return () => false;
  }

  const set = (body.targetList ?? []).map((target) => ast.unwrap(target, "ResTarget")?.name);
  return (column) => column.generation === null && !set.includes(column.name);
}

const PLAIN_TABLES = new Set<CatalogRelation["kind"]>(["table", "partitioned"]);

export function isEveryRowInserted(catalog: CatalogSnapshotAccessor, insert: Query): boolean {
  const relation = catalog.findRangeRelation(insert.relation);
  const written = catalog.listWrittenRelations(insert.relation, true);

  return (
    relation !== null &&
    written.every((each) => PLAIN_TABLES.has(each.kind)) &&
    !relation.beforeInsertRowTrigger &&
    !relation.insteadOf.includes("insert") &&
    insert.onConflictClause === undefined
  );
}

function canTriggerChange(relation: CatalogRelation): boolean {
  const moves = relation.kind === "partitioned" && relation.beforeInsertRowTrigger;
  return relation.beforeUpdateRowTrigger || moves;
}

interface ColumnFill {
  readonly name: InsertedName;
  readonly value: Node | undefined;
}

interface AddParamProofsOptions {
  readonly body: Query;
  readonly writes: Writes;
  readonly rows: readonly (readonly ColumnFill[])[];
  readonly isNullRefused: (name: string) => boolean;
}

function addParamProofs({ body, writes, rows, isNullRefused }: AddParamProofsOptions): Writes {
  const cast = ast.collectNodes(body, "TypeCast").map((typeCast) => findParamNumber(typeCast.arg));

  const refused = new Set(
    rows.flat().flatMap(({ name, value }) => {
      const param = findParamNumber(value);
      const isTyped = param === undefined || cast.includes(param);
      return !isTyped && typeof name === "string" && isNullRefused(name) ? [param] : [];
    }),
  );

  const isFilledByRefused = (row: readonly ColumnFill[], name: string) => {
    const param = findParamNumber(row.find((fill) => fill.name === name)?.value);
    return param !== undefined && refused.has(param);
  };

  return (name) => {
    const write = writes(name);
    const proven = rows.length > 0 && rows.every((row) => isFilledByRefused(row, name));
    return write === "value" && proven ? "non-null-value" : write;
  };
}

function findParamNumber(value: Node | undefined): number | undefined {
  return ast.unwrap(value, "ParamRef")?.number;
}

interface IsColumnNullRefusedOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly body: Query;
  readonly inherited: boolean;
  readonly name: string;
}

function isColumnNullRefused({
  catalog,
  body,
  inherited,
  name,
}: IsColumnNullRefusedOptions): boolean {
  const relation = catalog.findRangeRelation(body.relation);
  const column = relation?.columns.find((found) => found.name === name);
  const isIgnored = column?.identity !== "" && body.override === "OVERRIDING_USER_VALUE";

  if (relation === null || column === undefined || isIgnored) {
    return false;
  }

  const stored = { relation, column, inherited, write: "value" } as const;
  return catalog.resolveNullability(stored).kind === "nonnull";
}

function listSetFills(targets: readonly Node[] | undefined): readonly ColumnFill[] {
  const sets = (targets ?? []).map((target) => ast.unwrap(target, "ResTarget"));
  const plain = sets.filter((set) => set?.indirection === undefined);
  return plain.map((set) => ({ name: set?.name, value: findAssignedValue(set?.val) }));
}

function listInsertFills(
  catalog: CatalogSnapshotAccessor,
  insert: Query,
): readonly (readonly ColumnFill[])[] {
  const columns = catalog.findRangeRelation(insert.relation)?.columns ?? [];
  const statement = new InsertStatementAccessor(insert);
  const names = statement.listInsertedNames(columns);

  return statement.valuesRows.map((row) => {
    return isExpanded(row) ? [] : names.map((name, index) => ({ name, value: row[index] }));
  });
}

function buildUpdateWrites(
  relations: readonly CatalogRelation[],
  targets: readonly Node[] | undefined,
): Writes {
  return relations.some(canTriggerChange) ? () => "row" : buildSetWrites(targets);
}

function buildSetWrites(targets: readonly Node[] | undefined): Writes {
  const coerced = listSetFills(targets).filter((fill) => isCoercedToColumn(fill.value));
  return (name) => (coerced.some((fill) => fill.name === name) ? "value" : "row");
}

function findAssignedValue(node: Node | undefined): Node | undefined {
  const assigned = ast.unwrap(node, "MultiAssignRef");

  if (assigned === undefined) {
    return node;
  }

  const values = ast.unwrap(assigned.source, "RowExpr")?.args ?? [];
  return isExpanded(values) ? undefined : values[Number(assigned.colno) - 1];
}

function isExpanded(values: readonly Node[]): boolean {
  return values.some((value) => {
    return ast.isFieldStar(value) || ast.hasStar(ast.unwrap(value, "ColumnRef"));
  });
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

  if (row.length > width || isExpanded(row)) {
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
