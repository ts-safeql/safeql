import type { InsertStmt, Node, ParamRef, ResTarget, SelectStmt, TypeName } from "@pgsql/types";
import {
  isUserCast,
  type CatalogRelation,
  type CatalogRelationColumn,
  type CatalogSnapshotAccessor,
} from "./catalog";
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

export function buildStatementWrites(options: BuildStatementWritesOptions): Writes {
  const plan = buildWritePlan(options);
  return plan.returnsWrittenRow ? addParamProofs(options, plan) : plan.writes;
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

export interface ReturnedWrites {
  readonly relation: CatalogRelation;
  readonly updates: readonly ColumnFill[] | null;
}

export function findReturnedWrites(options: BuildStatementWritesOptions): ReturnedWrites | null {
  const { catalog, kind, body } = options;
  const relations = catalog.listWrittenRelations(body.relation, true);
  const inPlace = relations.every((relation) => PLAIN_TABLES.has(relation.kind));
  const { fills } = buildWritePlan(options);
  const isUpsert = body.onConflictClause?.action === "ONCONFLICT_UPDATE";
  const updated = isUpsert ? buildConflictFills(options) : fills;

  if (!inPlace || fills === null || updated === null) {
    return null;
  }

  const [updates] = updated.rows;
  return { relation: fills.relation, updates: kind === "update" || isUpsert ? updates : null };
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

export interface NullRefusal {
  readonly param: ParamRef;
  readonly relation: CatalogRelation;
  readonly column: CatalogRelationColumn;
  readonly filter: Node | undefined;
  readonly guards: readonly ParamRef[];
}

export function listNullRefusals(options: BuildStatementWritesOptions): readonly NullRefusal[] {
  const { catalog, body } = options;
  const { fills } = buildWritePlan(options);
  const own = [fills, buildConflictFills(options)].flatMap((each) => each ?? []);

  const nested = (body.withClause?.ctes ?? []).flatMap((cte) => {
    const [kind, query] = ast.toStatement(ast.unwrap(cte, "CommonTableExpr")?.ctequery);
    return listNullRefusals({ catalog, kind, body: query });
  });

  return [...own.flatMap((each) => listFillRefusals(options, each)), ...nested];
}

interface ValueFills {
  readonly relation: CatalogRelation;
  readonly rows: readonly (readonly ColumnFill[])[];
  readonly inherited: boolean;
  readonly filter: Node | undefined;
  readonly guards: readonly (object | undefined)[];
}

interface WritePlan {
  readonly writes: Writes;
  readonly fills: ValueFills | null;
  readonly returnsWrittenRow: boolean;
}

function buildWritePlan(options: BuildStatementWritesOptions): WritePlan {
  const { kind, body } = options;
  const action: string | undefined = body.onConflictClause?.action;

  if (kind === "update" && body.mergeWhenClauses === undefined) {
    return buildUpdatePlan(options);
  }

  if (kind !== "insert" || action === "ONCONFLICT_SELECT") {
    return { writes: () => "none", fills: null, returnsWrittenRow: false };
  }

  return buildInsertPlan(options);
}

function buildUpdatePlan({ catalog, kind, body }: BuildStatementWritesOptions): WritePlan {
  const relation = catalog.findRangeRelation(body.relation);
  const inherited = body.relation?.inh === true;
  const relations = catalog.listWrittenRelations(body.relation, inherited);
  const changeable = relations.some(canTriggerChange);
  const rows = [listSetFills(body.targetList)];
  const filter = body.whereClause;
  const guards = [body.fromClause, body.withClause];
  const fills = findValueFills({ relation, kind, changeable, inherited, rows, filter, guards });
  return { writes: buildUpdateWrites(changeable, body.targetList), fills, returnsWrittenRow: true };
}

function buildInsertPlan({ catalog, kind, body }: BuildStatementWritesOptions): WritePlan {
  const conflict = body.onConflictClause;
  const relation = catalog.findRangeRelation(body.relation);
  const changeable = relation?.beforeInsertRowTrigger === true;
  const inherited = relation?.kind === "partitioned";
  const inserted = changeable ? () => "row" as const : buildInsertWrites(catalog, body);
  const rows = listInsertFills(catalog, body);
  const select = ast.unwrap(body.selectStmt, "SelectStmt");
  const filter = select?.whereClause;
  const rest = [{ ...select, whereClause: undefined }, body.withClause];
  const guards = select?.valuesLists === undefined ? rest : [];
  const fills = findValueFills({ relation, kind, changeable, inherited, rows, filter, guards });

  if (conflict?.action !== "ONCONFLICT_UPDATE") {
    return { writes: inserted, fills, returnsWrittenRow: true };
  }

  const targets = conflict.targetList;
  const relations = catalog.listWrittenRelations(body.relation, inherited);
  const updated = buildUpdateWrites(relations.some(canTriggerChange), targets);
  const copied = listExcludedCopies(targets);

  const resolveWrite: Writes = (name) => {
    return updated(name) === "value" || copied.includes(name) ? inserted(name) : "row";
  };

  return { writes: resolveWrite, fills, returnsWrittenRow: false };
}

function buildConflictFills({ catalog, kind, body }: BuildStatementWritesOptions) {
  const conflict = body.onConflictClause;

  if (kind !== "insert" || conflict?.action !== "ONCONFLICT_UPDATE") {
    return null;
  }

  const relation = catalog.findRangeRelation(body.relation);
  const inherited = relation?.kind === "partitioned";
  const relations = catalog.listWrittenRelations(body.relation, inherited);
  const changeable = relations.some(canTriggerChange);
  const rows = [listSetFills(conflict.targetList)];
  const filter = conflict.whereClause;
  const guards = [body.selectStmt, body.withClause];
  return findValueFills({ relation, kind, changeable, inherited, rows, filter, guards });
}

interface FindValueFillsOptions {
  readonly relation: CatalogRelation | null;
  readonly kind: StatementKind;
  readonly changeable: boolean;
  readonly inherited: boolean;
  readonly rows: readonly (readonly ColumnFill[])[];
  readonly filter: Node | undefined;
  readonly guards: readonly (object | undefined)[];
}

function findValueFills(options: FindValueFillsOptions): ValueFills | null {
  const { relation, kind, changeable, inherited, rows, filter, guards } = options;
  const isRuled = relation?.insteadOf.includes(kind) === true;

  return relation === null || changeable || isRuled
    ? null
    : { relation, rows, inherited, filter, guards };
}

function listFillRefusals(
  { catalog, body }: BuildStatementWritesOptions,
  fills: ValueFills,
): readonly NullRefusal[] {
  const { relation, rows, filter, guards } = fills;
  const written = rows.flat().map(({ value }) => findWrittenParam(value));

  return rows.flat().flatMap(({ name, value }) => {
    const param = findWrittenParam(value);
    const column = relation.columns.find((found) => found.name === name);

    if (param === undefined || column === undefined || canCastNullToValue(catalog, column, value)) {
      return [];
    }

    const others = ast.collectNodes(guards, "ParamRef").filter((found) => !written.includes(found));

    return isColumnNullRefused({ catalog, body, fills, column })
      ? [{ param, relation, column, filter, guards: others }]
      : [];
  });
}

function findWrittenParam(value: Node | undefined): ParamRef | undefined {
  const cast = ast.unwrap(value, "TypeCast");
  return cast === undefined ? ast.unwrap(value, "ParamRef") : findWrittenParam(cast.arg);
}

function listCastTypes(value: Node | undefined): readonly (TypeName | undefined)[] {
  const cast = ast.unwrap(value, "TypeCast");
  return cast === undefined ? [] : [cast.typeName, ...listCastTypes(cast.arg)];
}

function canTriggerChange(relation: CatalogRelation): boolean {
  const moves = relation.kind === "partitioned" && relation.beforeInsertRowTrigger;
  return relation.beforeUpdateRowTrigger || moves;
}

interface ColumnFill {
  readonly name: InsertedName;
  readonly value: Node | undefined;
}

function addParamProofs(options: BuildStatementWritesOptions, plan: WritePlan): Writes {
  const { writes, fills } = plan;
  const rows = fills?.rows ?? [];
  const cast = ast.collectNodes(options.body, "TypeCast").map(({ arg }) => findParamNumber(arg));
  const refusals = fills === null ? [] : listFillRefusals(options, fills);

  const refused = new Set(
    refusals.flatMap(({ param }) => (cast.includes(param.number) ? [] : [param.number])),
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
  readonly fills: ValueFills;
  readonly column: CatalogRelationColumn;
}

function isColumnNullRefused({
  catalog,
  body,
  fills,
  column,
}: IsColumnNullRefusedOptions): boolean {
  const { relation, inherited } = fills;
  const isIgnored = column.identity !== "" && body.override === "OVERRIDING_USER_VALUE";

  if (isIgnored) {
    return false;
  }

  const stored = { relation, column, inherited, write: "value" } as const;
  return catalog.resolveNullability(stored).kind === "nonnull";
}

function canCastNullToValue(
  catalog: CatalogSnapshotAccessor,
  column: CatalogRelationColumn,
  value: Node | undefined,
) {
  const steps = listCastTypes(value).flatMap((type) => catalog.findCastType(type)?.oid ?? []);
  const path = [...steps.reverse(), column.typeOid].map((oid) => catalog.resolveBaseTypeOid(oid));

  return catalog.snapshot.casts.some((cast) => {
    const runs = path.some((source, index) => {
      return source === cast.sourceType && path[index + 1] === cast.targetType;
    });

    return isUserCast(cast) && !cast.strict && runs;
  });
}

function listSetFills(targets: readonly Node[] | undefined): readonly ColumnFill[] {
  const sets = (targets ?? []).map((target) => ast.unwrap(target, "ResTarget"));
  const plain = sets.filter((set) => set?.indirection === undefined);
  return plain.map((set) => ({ name: set?.name, value: findAssignedValue(set?.val) }));
}

export function listInsertFills(
  catalog: CatalogSnapshotAccessor,
  insert: Query,
): readonly (readonly ColumnFill[])[] {
  const columns = catalog.findRangeRelation(insert.relation)?.columns ?? [];
  const statement = new InsertStatementAccessor(insert);
  const names = statement.listInsertedNames(columns);

  const { select } = statement;
  const targets = select?.valuesLists === undefined ? (select?.targetList ?? []) : [];
  const selected = targets.flatMap((target) => ast.unwrap(target, "ResTarget")?.val ?? []);
  const rows = selected.length === 0 ? statement.valuesRows : [selected];

  return rows.map((row) => {
    return isExpanded(row) ? [] : names.map((name, index) => ({ name, value: row[index] }));
  });
}

function buildUpdateWrites(changeable: boolean, targets: readonly Node[] | undefined): Writes {
  return changeable ? () => "row" : buildSetWrites(targets);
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

  if (names.includes(null)) {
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
