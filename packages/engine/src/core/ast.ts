import type {
  A_Const,
  A_Expr,
  CaseExpr,
  ColumnRef,
  FuncCall,
  IntoClause,
  JoinExpr,
  LimitOption,
  MergeMatchKind,
  MergeStmt,
  MergeWhenClause,
  Node,
  NullTest,
  NullTestType,
  OnConflictClause,
  OverridingKind,
  ParseResult,
  RangeVar,
  ReturningClause,
  SelectStmt,
  SetOperation,
  SubLink,
  TypeName,
  WithClause,
} from "@pgsql/types";
import type { StatementKind } from "./types";

type KeysOfEach<Union> = Union extends unknown ? keyof Union : never;

type NodeTag = KeysOfEach<Node>;

type NodeOf<Tag extends NodeTag> = Tag extends NodeTag
  ? Extract<Node, Readonly<Record<Tag, unknown>>>[Tag]
  : never;

type NodeEntry = { readonly [Tag in NodeTag]: readonly [Tag, NodeOf<Tag>] }[NodeTag];

export type NodeHandlers<Context, Result> = {
  readonly [Tag in NodeTag]?: (context: Context, body: NodeOf<Tag>) => Result;
};

export interface Query {
  readonly distinctClause?: Node[];
  readonly intoClause?: IntoClause;
  readonly targetList?: Node[];
  readonly fromClause?: Node[];
  readonly whereClause?: Node;
  readonly groupClause?: Node[];
  readonly groupDistinct?: boolean;
  readonly havingClause?: Node;
  readonly windowClause?: Node[];
  readonly valuesLists?: Node[];
  readonly sortClause?: Node[];
  readonly limitOffset?: Node;
  readonly limitCount?: Node;
  readonly limitOption?: LimitOption;
  readonly lockingClause?: Node[];
  readonly withClause?: WithClause;
  readonly op?: SetOperation;
  readonly all?: boolean;
  readonly larg?: SelectStmt;
  readonly rarg?: SelectStmt;
  readonly relation?: RangeVar;
  readonly cols?: Node[];
  readonly selectStmt?: Node;
  readonly onConflictClause?: OnConflictClause;
  readonly returningClause?: ReturningClause;
  readonly override?: OverridingKind;
  readonly usingClause?: Node[];
  readonly sourceRelation?: Node;
  readonly joinCondition?: Node;
  readonly mergeWhenClauses?: Node[];
}

export type Statement = readonly [StatementKind, Query];

export interface MergeAction {
  readonly matchKind: MergeMatchKind | undefined;
  readonly statement: Statement;
}

type OutsideSubqueryNode = readonly ["ColumnRef", ColumnRef] | readonly ["SubLink", SubLink];

export type Selection =
  Readonly<{ kind: "element" | "slice" }> | Readonly<{ kind: "field"; name: string | undefined }>;

class ParseTreeAccessor {
  getEntry(node: Node | undefined): NodeEntry | readonly [undefined, undefined] {
    const [first] = node === undefined ? [] : Object.entries(node);
    return first === undefined ? NO_ENTRY : (first as NodeEntry);
  }

  findHandler<Context, Result>(
    handlers: NodeHandlers<Context, Result>,
    node: Node | undefined,
  ): ((context: Context) => Result) | undefined {
    const [entry] = this.listEntries(node);
    return entry === undefined ? undefined : findEntryHandler(handlers, entry);
  }

  unwrap<Tag extends NodeTag>(node: Node | undefined, tag: Tag): NodeOf<Tag> | undefined {
    const [key, body] = this.getEntry(node);
    return key === tag ? (body as NodeOf<Tag>) : undefined;
  }

  toLooseShape(node: object | undefined): string | undefined {
    return JSON.stringify(node, (field, value: unknown) => this.removeSpelling(field, value));
  }

  removeSpelling(field: string, value: unknown): unknown {
    return UNCOMPARED.test(field) ? undefined : removeCastsAndConstants(value);
  }

  listConjuncts(node: Node | undefined): readonly Node[] {
    const { boolop, args = [] } = this.unwrap(node, "BoolExpr") ?? {};

    if (boolop === "AND_EXPR") {
      return args.flatMap((arg) => this.listConjuncts(arg));
    }

    return node === undefined ? [] : [node];
  }

  listConstants(value: object | undefined): readonly string[] {
    return this.collectNodes(value, "A_Const").map(getConstantText);
  }

  listEntries(value: object | undefined): readonly NodeEntry[] {
    return listOwnObjects(value).flatMap((node) => Object.entries(node) as NodeEntry[]);
  }

  hasNode(value: object | undefined, tag: NodeTag): boolean {
    return walkObjects(value).some((node) => findOwnValue(node, tag) !== undefined);
  }

  collectNodes<Tag extends NodeTag>(value: object | undefined, tag: Tag): readonly NodeOf<Tag>[] {
    return walkObjects(value).flatMap((node) => {
      const body = findOwnValue(node, tag);
      return body === undefined ? [] : [body as NodeOf<Tag>];
    });
  }

  listRangeNames(value: object | undefined): readonly string[] {
    const tables = this.collectNodes(value, "RangeVar").map((range) => range.relname);
    const ctes = this.collectNodes(value, "CommonTableExpr").map((cte) => cte.ctename);

    const aliases = [
      ...this.collectNodes(value, "RangeVar"),
      ...this.collectNodes(value, "RangeSubselect"),
      ...this.collectNodes(value, "RangeFunction"),
      ...this.collectNodes(value, "RangeTableFunc"),
      ...this.collectNodes(value, "JoinExpr"),
    ].map((range) => range.alias?.aliasname);

    return [...tables, ...ctes, ...aliases].flatMap((name) => name ?? []);
  }

  collectOutsideSubqueries(value: object | undefined): readonly OutsideSubqueryNode[] {
    return collectOutside(value);
  }

  getSval(node: Node | undefined): string | undefined {
    return this.unwrap(node, "String")?.sval;
  }

  listNames(list: readonly Node[] | undefined): readonly (string | undefined)[] {
    return (list ?? []).map((item) => this.getSval(item));
  }

  buildNames(names: readonly string[]): Node[] {
    return names.map((sval) => ({ String: { sval } }));
  }

  getBuiltinName(list: readonly Node[] | undefined): string | null {
    const [first, second, ...rest] = this.listNames(list);

    if (second === undefined) {
      return first ?? null;
    }

    return first === "pg_catalog" && rest.length === 0 ? second : null;
  }

  getCalleeName(call: FuncCall | undefined) {
    return this.listNames(call?.funcname).at(-1);
  }

  getCastTarget(typeName: TypeName | undefined): string | null {
    if (typeName?.typmods !== undefined || typeName?.arrayBounds !== undefined) {
      return null;
    }

    return this.listNames(typeName?.names).at(-1) ?? null;
  }

  getBuiltinCastTarget(typeName: TypeName | undefined): string | null {
    return this.getCastTarget(typeName) === null ? null : this.getBuiltinName(typeName?.names);
  }

  listSelections(steps: readonly Node[] | undefined): readonly Selection[] {
    return (steps ?? []).reduce<readonly Selection[]>((found, step) => {
      const subscript = this.unwrap(step, "A_Indices");

      if (subscript === undefined) {
        return [...found, { kind: "field", name: this.getSval(step) }];
      }

      const last = found.at(-1);
      const isNew = last === undefined || last.kind === "field";
      const others = isNew ? found : found.slice(0, -1);
      const kind = subscript.is_slice === true ? "slice" : "element";
      return [...others, !isNew && last.kind === "slice" ? last : { kind }];
    }, []);
  }

  listJsonInputs(values: readonly Node[] | undefined): readonly (Node | undefined)[] {
    return (values ?? []).map((value) => {
      const pair = this.unwrap(value, "JsonKeyValue");
      return (pair?.value ?? this.unwrap(value, "JsonValueExpr"))?.raw_expr;
    });
  }

  listCaseResults(caseExpr: CaseExpr): readonly Node[] {
    const results = (caseExpr.args ?? []).map((arm) => this.unwrap(arm, "CaseWhen")?.result);
    return [caseExpr.defresult, ...results].filter((node) => node !== undefined);
  }

  isNullConstant(node: Node | undefined): boolean {
    return this.unwrap(node, "A_Const")?.isnull === true;
  }

  findNullTest(node: Node | undefined): NullTest | undefined {
    const { kind, lexpr, rexpr } = this.unwrap(node, "A_Expr") ?? {};
    const nulltesttype = NULL_TEST_TYPES[String(kind)];

    if (nulltesttype === undefined) {
      return this.unwrap(node, "NullTest");
    }

    if (this.isNullConstant(rexpr)) {
      return { arg: lexpr, nulltesttype };
    }

    return this.isNullConstant(lexpr) ? { arg: rexpr, nulltesttype } : undefined;
  }

  getIntegerConstant(node: Node | undefined): number | null {
    const cast = this.unwrap(node, "TypeCast");

    if (cast !== undefined) {
      const kept = INTEGER_TYPES.has(this.getBuiltinCastTarget(cast.typeName) ?? "");
      return kept ? this.getIntegerConstant(cast.arg) : null;
    }

    const ival = this.unwrap(node, "A_Const")?.ival;
    return ival === undefined ? null : Number(ival.ival ?? 0);
  }

  getStringConstant(node: Node | undefined): string | null {
    return this.unwrap(node, "A_Const")?.sval?.sval ?? null;
  }

  isStar(field: Node | undefined) {
    return this.unwrap(field, "A_Star") !== undefined;
  }

  isFieldStar(node: Node | undefined) {
    return this.isStar(this.unwrap(node, "A_Indirection")?.indirection?.at(-1));
  }

  hasStar(columnRef: ColumnRef | undefined) {
    return (columnRef?.fields ?? []).some((field) => this.isStar(field));
  }

  getTargetList(query: Query) {
    return query.returningClause?.exprs ?? query.targetList;
  }

  isSetOperation(query: SelectStmt | undefined): boolean {
    return query?.op !== undefined && query.op !== "SETOP_NONE";
  }

  hasAggregateSyntax(call: FuncCall): boolean {
    return AGGREGATE_SYNTAX.some((key) => call[key] !== undefined);
  }

  toStatement(node: Node | undefined): Statement {
    const [name, body] = this.getEntry(node);

    switch (name) {
      case "SelectStmt":
        return ["select", body];
      case "InsertStmt":
        return ["insert", body];
      case "UpdateStmt":
        return ["update", body];
      case "DeleteStmt":
        return ["delete", body];
      case "MergeStmt":
        return ["update", toUpdateFromMerge(body)];
      default:
        return ["command", {}];
    }
  }

  listMergeActions({ relation, mergeWhenClauses }: Query): readonly MergeAction[] {
    return this.collectNodes(mergeWhenClauses, "MergeWhenClause").flatMap((clause) => {
      const statement = toActionStatement(relation, clause);
      return statement === null ? [] : [{ matchKind: clause.matchKind, statement }];
    });
  }

  findOptionalSource({ fromClause }: Query): JoinExpr | undefined {
    const [from] = fromClause ?? [];
    const join = this.unwrap(from, "JoinExpr");
    return join?.larg === NO_ROW_SOURCE ? join : undefined;
  }

  getFirstStatement(tree: ParseResult): Statement {
    return this.toStatement(this.getFirstStatementNode(tree));
  }

  getFirstStatementNode(tree: ParseResult): Node | undefined {
    const [first] = tree.stmts ?? [];
    return first?.stmt;
  }

  isSingleSettingShown(statement: Node | undefined): boolean {
    const name = this.unwrap(statement, "VariableShowStmt")?.name;
    return name !== undefined && name.toLowerCase() !== "all";
  }

  getOperatorName(expression: A_Expr | undefined): string | null {
    return this.getBuiltinName(expression?.name);
  }

  listOperands(expression: A_Expr | undefined): readonly Node[] {
    const rights = this.listRightOperands(expression?.rexpr);
    const left = expression?.lexpr;
    return left === undefined ? rights : [left, ...rights];
  }

  private listRightOperands(right: Node | undefined): readonly Node[] {
    const items = this.unwrap(right, "List")?.items;

    if (items !== undefined) {
      return items;
    }

    return right === undefined ? [] : this.listPatternOperands(right);
  }

  private listPatternOperands(pattern: Node): readonly Node[] {
    const call = this.unwrap(pattern, "FuncCall");
    const name = this.getCalleeName(call);

    if (name === undefined || !ESCAPE_FUNCTIONS.has(name)) {
      return [pattern];
    }

    return call?.args ?? [];
  }
}

export const ast = new ParseTreeAccessor();

const NULL_TEST_TYPES: Readonly<Record<string, NullTestType>> = {
  AEXPR_DISTINCT: "IS_NOT_NULL",
  AEXPR_NOT_DISTINCT: "IS_NULL",
};

const NO_ENTRY = [undefined, undefined] as const;

export const UNCOMPARED = /^(location|(rexpr_)?list_(start|end)|row_format)$/;

const AGGREGATE_SYNTAX = [
  "over",
  "agg_star",
  "agg_distinct",
  "agg_order",
  "agg_filter",
  "agg_within_group",
] as const satisfies readonly (keyof FuncCall)[];

const ESCAPE_FUNCTIONS = new Set(["like_escape", "similar_to_escape"]);
const INTEGER_TYPES = new Set(["int2", "int4", "int8"]);

const NO_ROW_SOURCE: Node = { RangeSubselect: { subquery: { SelectStmt: {} } } };

function findEntryHandler<Context, Result, Tag extends NodeTag>(
  handlers: NodeHandlers<Context, Result>,
  [tag, body]: readonly [Tag, NodeOf<Tag>],
) {
  const handler: NodeHandlers<Context, Result>[Tag] = handlers[tag];
  return handler === undefined ? undefined : (context: Context) => handler(context, body);
}

function removeCastsAndConstants(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.every((item: Node) => ast.getSval(item) !== undefined) ? value.at(-1) : value;
  }

  const [node] = listOwnObjects(value) as readonly Node[];
  const cast = ast.unwrap(node, "TypeCast");

  if (cast !== undefined) {
    return removeCastsAndConstants(cast.arg);
  }

  return ast.unwrap(node, "A_Const") === undefined ? value : "constant";
}

function getConstantText({ ival, fval, sval, boolval, bsval }: A_Const): string {
  const number = ival === undefined ? undefined : (ival.ival ?? 0);
  const text = String(number ?? sval?.sval ?? fval?.fval ?? bsval?.bsval ?? boolval?.boolval);
  return /\d/.test(text) && !Number.isNaN(Number(text)) ? String(Number(text)) : text;
}

function findOwnValue(node: object, key: string): unknown {
  const [, value] = Object.entries(node).find(([name]) => name === key) ?? [];
  return value;
}

function listOwnObjects(value: unknown): readonly object[] {
  if (Array.isArray(value)) {
    return value.flatMap((item: unknown) => listOwnObjects(item));
  }

  return typeof value === "object" && value !== null ? [value] : [];
}

function collectOutside(value: unknown): readonly OutsideSubqueryNode[] {
  if (Array.isArray(value)) {
    return value.flatMap((item: unknown) => collectOutside(item));
  }

  const [node] = listOwnObjects(value);

  return Object.entries(node ?? {}).flatMap(([key, child]): readonly OutsideSubqueryNode[] => {
    switch (key) {
      case "ColumnRef":
        return [[key, child as ColumnRef]];
      case "SubLink": {
        const sublink = child as SubLink;
        return [[key, sublink], ...collectOutside(sublink.testexpr)];
      }
      default:
        return collectOutside(child);
    }
  });
}

function walkObjects(value: unknown): readonly object[] {
  const found: object[] = [];
  const pending: unknown[] = [value];

  while (pending.length > 0) {
    const next = pending.pop();
    const [node] = Array.isArray(next) ? [] : listOwnObjects(next);
    const children: unknown[] = Array.isArray(next) ? next : Object.values(node ?? {});

    if (node !== undefined) {
      found.push(node);
    }

    pending.push(...[...children].reverse());
  }

  return found;
}

function toActionStatement(
  relation: RangeVar | undefined,
  { commandType, targetList, values }: MergeWhenClause,
): Statement | null {
  switch (commandType) {
    case "CMD_INSERT": {
      const row = { SelectStmt: { valuesLists: [{ List: { items: values } }] } };
      const selectStmt = values === undefined ? undefined : row;
      return ["insert", { relation, cols: targetList, selectStmt }];
    }
    case "CMD_UPDATE":
      return ["update", { relation, targetList }];
    case "CMD_DELETE":
      return ["delete", { relation }];
    default:
      return null;
  }
}

function hasUnmatchedTargetAction(merge: MergeStmt): boolean {
  return ast.listMergeActions(merge).some(({ matchKind }) => {
    return matchKind === "MERGE_WHEN_NOT_MATCHED_BY_SOURCE";
  });
}

function buildOptionalSource(source: Node): Node {
  return { JoinExpr: { jointype: "JOIN_LEFT", larg: NO_ROW_SOURCE, rarg: source } };
}

function toUpdateFromMerge(merge: MergeStmt): Query {
  const source = merge.sourceRelation;
  const placed = source !== undefined && hasUnmatchedTargetAction(merge);

  return {
    relation: merge.relation,
    withClause: merge.withClause,
    returningClause: merge.returningClause,
    mergeWhenClauses: merge.mergeWhenClauses,
    fromClause: source === undefined ? [] : [placed ? buildOptionalSource(source) : source],
  };
}
