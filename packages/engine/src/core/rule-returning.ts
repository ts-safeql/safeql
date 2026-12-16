import type { A_Const, ColumnRef, InsertStmt, Node } from "@pgsql/types";
import { ast, type Query } from "./ast";
import { LITERAL, UNPROVEN } from "./rules";
import type { CatalogRelation, CatalogRelationColumn } from "./catalog";
import type { Output } from "./relations";
import { type ColumnSource, type ExpressionScope, scopes } from "./scope";
import { InsertStatementAccessor } from "./writes";

export type InsertedLookup = (relation: CatalogRelation, name: string) => ColumnSource | null;

export function createInsertedLookup(
  insert: Query,
  output: () => Output | undefined,
): InsertedLookup {
  const statement = new InsertStatementAccessor(insert);

  return (relation, name) => {
    const index = statement.listInsertedNames(relation.columns).indexOf(name);

    const defaulted = statement.valuesRows.some(
      (row) => ast.unwrap(row[index], "SetToDefault") !== undefined,
    );

    const written = index < 0 || defaulted ? undefined : output();
    return written?.complete === true ? (written.columns[index]?.source ?? null) : null;
  };
}

const UNFOLLOWED: ColumnSource = { kind: "known", nullability: UNPROVEN };
const CONSTANT: ColumnSource = { kind: "known", nullability: LITERAL };

function findInsteadAction(
  scope: ExpressionScope,
  relation: CatalogRelation,
): InsertStmt | undefined {
  const [definition, ...others] = relation.insertRules;
  const parsed = definition === undefined ? undefined : scope.parser?.parse(definition);

  if (parsed?.ok !== true || others.length > 0) {
    return undefined;
  }

  const rule = ast.unwrap(ast.getFirstStatementNode(parsed.tree), "RuleStmt");
  const [action, ...more] = rule?.actions ?? [];
  const unconditional = rule?.whereClause === undefined && more.length === 0;

  if (rule?.instead !== true || !unconditional) {
    return undefined;
  }

  return ast.unwrap(action, "InsertStmt");
}

function isPlainTable(target: CatalogRelation | null): target is CatalogRelation {
  return (
    target?.kind === "table" &&
    !target.beforeInsertRowTrigger &&
    !target.insteadOf.includes("insert")
  );
}

function isBuiltinAssignment({ catalog }: ExpressionScope, column: CatalogRelationColumn): boolean {
  return !catalog.hasUserCast(catalog.resolveBaseTypeOid(column.typeOid));
}

type Follow = (name: string) => ColumnSource | null;

interface ResolveWrittenSourceOptions {
  readonly scope: ExpressionScope;
  readonly value: Node | undefined;
  readonly inserted: Follow;
}

interface ResolveNewRowSourceOptions {
  readonly scope: ExpressionScope;
  readonly value: ColumnRef;
  readonly inserted: Follow;
}

function resolveWrittenSource({
  scope,
  value,
  inserted,
}: ResolveWrittenSourceOptions): ColumnSource {
  const [key, body] = ast.getEntry(value);

  switch (key) {
    case "TypeCast": {
      const builtin = scope.builtins.isBuiltinCast(scope, body);
      return builtin ? resolveConstantSource(ast.unwrap(body.arg, "A_Const")) : UNFOLLOWED;
    }
    case "A_Const":
      return resolveConstantSource(body);
    case "ColumnRef":
      return resolveNewRowSource({ scope, value: body, inserted });
    default:
      return UNFOLLOWED;
  }
}

function resolveConstantSource(constant: A_Const | undefined): ColumnSource {
  if (constant === undefined || constant.isnull === true) {
    return UNFOLLOWED;
  }

  return CONSTANT;
}

function resolveNewRowSource({ scope, value, inserted }: ResolveNewRowSourceOptions): ColumnSource {
  const [row, name, ...rest] = ast.listNames(value.fields);
  const followed = row === "new" && name !== undefined && rest.length === 0 ? inserted(name) : null;

  if (followed === null) {
    return UNFOLLOWED;
  }

  return { kind: "known", nullability: scopes.resolveSourceNullability(scope, followed) };
}

interface ResolveRuleReturningOptions {
  readonly scope: ExpressionScope;
  readonly relation: CatalogRelation;
  readonly inserted: InsertedLookup;
}

export function resolveRuleReturning({
  scope,
  relation,
  inserted,
}: ResolveRuleReturningOptions): readonly ColumnSource[] | null {
  const action = findInsteadAction(scope, relation);

  const target = action === undefined ? null : scope.catalog.findRangeRelation(action.relation);
  const statement = new InsertStatementAccessor(action);
  const [row, ...others] = statement.valuesRows;
  const returned = action?.returningClause?.exprs ?? [];
  const numbered = relation.columns.every((column, index) => column.number === index + 1);

  if (!isPlainTable(target) || row === undefined || others.length > 0 || !numbered) {
    return null;
  }

  if (action?.onConflictClause !== undefined || returned.length !== relation.columns.length) {
    return null;
  }

  const names = statement.listInsertedNames(target.columns);

  if (names.length !== row.length) {
    return null;
  }

  const alias = action?.relation?.alias?.aliasname ?? target.name;

  const findInserted: Follow = (name) => {
    const column = relation.columns.find((found) => found.name === name);
    return column && isBuiltinAssignment(scope, column) ? inserted(relation, name) : null;
  };

  return returned.map((item) => {
    const ref = ast.unwrap(ast.unwrap(item, "ResTarget")?.val, "ColumnRef");
    const [qualifier, name, ...rest] = ast.listNames(ref?.fields);
    const column = target.columns.find((found) => found.name === name);
    const index = names.indexOf(name);
    const followed = qualifier === alias && rest.length === 0 && column?.generated === "";

    if (!followed || index < 0 || !isBuiltinAssignment(scope, column)) {
      return UNFOLLOWED;
    }

    return resolveWrittenSource({ scope, value: row[index], inserted: findInserted });
  });
}
