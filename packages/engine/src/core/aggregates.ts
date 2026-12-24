import {
  type FunctionRule,
  SET_RETURNING,
  aggregateRules,
  functionRules,
  windowRules,
  type Nullability,
  buildCitedNonnull,
  buildNonnull,
  buildNullable,
  listBuiltins,
} from "./rules";
import type {
  FuncCall,
  JsonArrayAgg,
  JsonObjectAgg,
  Node,
  SelectStmt,
  SubLink,
  WindowDef,
} from "@pgsql/types";
import { type ExpressionScope, isType, scopes } from "./scope";
import { ast, type Query } from "./ast";
import { callRules } from "./calls";
import { expressionNullability } from "./expr";
import { type NamespaceItem, scopeBuilder } from "./relations";
import { intervals } from "./intervals";
import { isEveryRowInserted } from "./writes";

interface FieldSelection {
  readonly row: Node;
  readonly name: string;
}

interface ResolveWindowValueOptions {
  readonly scope: ExpressionScope;
  readonly call: FuncCall;
  readonly over: WindowDef;
}

interface IsFollowingArgsOptions {
  readonly scope: ExpressionScope;
  readonly rule: FunctionRule;
  readonly args: readonly Nullability[];
  readonly over: WindowDef;
}

interface FindFrameOptions {
  readonly windows: ReadonlyMap<string | undefined, WindowDef | undefined>;
  readonly definition: WindowDef | undefined;
  readonly reference: string | undefined;
}

interface FrameOffsetOptions {
  readonly scope: ExpressionScope;
  readonly offset: Node;
  readonly orderKey: Node | undefined;
}

interface ResolveEmptyInputAggregateOptions {
  readonly scope: ExpressionScope;
  readonly call: FuncCall;
  readonly rule: FunctionRule;
}

interface HasOwnedAggregateOptions {
  readonly owner: ExpressionScope;
  readonly written: ExpressionScope;
  readonly node: object | undefined;
}

interface HasOwnedQueryAggregateOptions {
  readonly owner: ExpressionScope;
  readonly written: ExpressionScope;
  readonly node: Node | undefined;
}

class AggregateNullabilityResolver {
  private readonly oneRowScopes = new WeakMap<ExpressionScope, boolean>();
  private readonly keptRowQueries = new WeakMap<Query, boolean>();

  findOrderedSetTypingArgs(
    scope: ExpressionScope,
    call: FuncCall | undefined,
  ): readonly Node[] | null {
    if (
      call?.agg_within_group === undefined ||
      this.findBuiltinAggregate(scope, call) === undefined
    ) {
      return null;
    }

    const typedByOrder = ["percentile_disc", "mode"].includes(this.getFunctionName(call));
    return typedByOrder ? this.listOrderedNodes(call) : [];
  }

  isAggregateOrWindowCall(scope: ExpressionScope, call: FuncCall): boolean {
    return ast.hasAggregateSyntax(call) || this.findBuiltinAggregate(scope, call) !== undefined;
  }

  findCountedGroup(scope: ExpressionScope, condition: Node): Query | undefined {
    const expression = ast.unwrap(condition, "A_Expr");
    const call = ast.unwrap(expression?.lexpr, "FuncCall");
    const operator = ast.getOperatorName(expression);
    const bound = ast.getIntegerConstant(expression?.rexpr);
    const isPositive = (operator === ">" && bound === 0) || (operator === ">=" && bound === 1);

    const isCount =
      call !== undefined &&
      this.getFunctionName(call) === "count" &&
      call.over === undefined &&
      scope.builtins.isBuiltinCall(scope, call);

    if (
      !isPositive ||
      !isCount ||
      expression?.kind !== "AEXPR_OP" ||
      !scope.builtins.isBuiltinOperation(scope, expression)
    ) {
      return undefined;
    }

    return this.findAggregateLevel(scope, call)?.query;
  }

  isRowKeptWithoutInput(scope: ExpressionScope): boolean {
    if (scope.aggregateInputOf === scope.query) {
      return false;
    }

    const known = this.keptRowQueries.get(scope.query);

    if (known !== undefined) {
      return known;
    }

    this.keptRowQueries.set(scope.query, true);
    const kept = this.checkRowKeptWithoutInput(scope);
    this.keptRowQueries.set(scope.query, kept);
    return kept;
  }

  private checkRowKeptWithoutInput(scope: ExpressionScope): boolean {
    const { query } = scope;

    if (this.findHavingGroup(scope) === query) {
      return false;
    }

    if ((query.groupClause ?? []).length > 0) {
      return scopes.hasEmptyGroupingSet(query);
    }

    return query.havingClause !== undefined || this.isAggregated(scope);
  }

  findHavingGroup(scope: ExpressionScope): Query | null {
    const having = scope.query.havingClause;
    const rejected = new Set(callRules.listNullRejected(scope, having).map(({ key }) => key));

    const isReached = (call: FuncCall) => {
      const rule = this.findBuiltinAggregate(scope, call);
      const key = scopes.toExpressionKey(scope, { FuncCall: call })?.key;
      const owned = this.findOwner(scope, call)?.query === scope.query;
      return owned && rule !== undefined && EMPTY_INPUT.has(rule.result) && rejected.has(key ?? "");
    };

    const counted = ast.listConjuncts(having).some((condition) => {
      return this.findCountedGroup(scope, condition) === scope.query;
    });

    const reached = ast.collectNodes(having, "FuncCall").some(isReached);
    return counted || reached ? scope.query : null;
  }

  resolveAggregateOrWindowCall(scope: ExpressionScope, call: FuncCall): Nullability {
    const { over } = call;
    const windowed = over === undefined ? null : this.resolveWindowValue({ scope, call, over });

    if (windowed !== null) {
      scope.builtins.recordCall({ scope, call, kind: "window" });
      return windowed;
    }

    const rule = this.findAggregateRule(scope, call);

    if (rule === undefined) {
      return buildNullable("unlisted-function-can-be-null");
    }

    if (over !== undefined || !EMPTY_INPUT.has(rule.result)) {
      scope.builtins.recordCall({ scope, call, kind: over ? "window-aggregate" : "aggregate" });
    }

    if (!EMPTY_INPUT.has(rule.result)) {
      return expressionNullability.mergeNullability({
        nullClass: rule.result,
        rule: rule.id,
        inputs: [],
      });
    }

    return this.resolveEmptyInputAggregate({ scope, call, rule });
  }

  resolveAggregatedElements(scope: ExpressionScope, call: FuncCall): Nullability | null {
    const [arg, ...rest] = call.args ?? [];

    if (
      this.findBuiltinAggregate(scope, call)?.name !== "array_agg" ||
      arg === undefined ||
      rest.length > 0
    ) {
      return null;
    }

    const filtered = callRules.listNullRejected(scope, call.agg_filter);

    return expressionNullability.resolveNullability(
      scopes.addNarrowedKeys({
        scope: this.toAggregateInput(scope, call),
        keys: filtered,
        by: "filter",
      }),
      arg,
    );
  }

  listRowSources(scope: ExpressionScope, targets: object | undefined): readonly FuncCall[] {
    const { groupClause, sortClause, distinctClause, windowClause } = scope.query;
    const selected = this.listSetReturningCalls(scope, targets);
    const shapes = selected.map((call) => scopes.toShape(scope, { FuncCall: call }));
    const clauses = [groupClause, sortClause, distinctClause, windowClause];

    const added = this.listSetReturningCalls(scope, clauses).filter((call) => {
      return !shapes.includes(scopes.toShape(scope, { FuncCall: call }));
    });

    return [...selected, ...added];
  }

  private listSetReturningCalls(
    scope: ExpressionScope,
    node: object | undefined,
  ): readonly FuncCall[] {
    return ast.listEntries(node).flatMap(([key, value]) => {
      switch (key) {
        case "SubLink":
          return [];
        case "FuncCall": {
          return scope.builtins.canReturnSet(scope, value)
            ? [value]
            : this.listSetReturningCalls(scope, value);
        }
        default:
          return this.listSetReturningCalls(scope, value);
      }
    });
  }

  resolveScalarSubquery(scope: ExpressionScope, sublink: SubLink): Nullability {
    const { value, single, inner } = scopeBuilder.getSubqueryTarget(scope, sublink);
    const nested = inner();

    if (!single || !this.hasExactlyOneRow(nested)) {
      return buildNullable("subquery-can-return-no-row");
    }

    const column = expressionNullability.resolveNullability(nested, value);

    if (column.kind !== "nonnull") {
      return column;
    }

    const cited = listBuiltins(column);
    return buildCitedNonnull("single-row-subquery-nonnull-with-nonnull-value", cited);
  }

  private getFunctionName(call: FuncCall): string {
    return ast.getBuiltinName(call.funcname) ?? "";
  }

  private findBuiltinAggregate(scope: ExpressionScope, call: FuncCall) {
    const name = this.getFunctionName(call);
    const ordered = call.agg_within_group !== undefined;
    const rule = ORDERED_SET.has(name) === ordered ? AGGREGATES.get(name) : undefined;
    return rule !== undefined && scope.builtins.isBuiltinCall(scope, call) ? rule : undefined;
  }

  private isAggregateCall(scope: ExpressionScope, call: FuncCall): boolean {
    return call.over === undefined && this.isAggregateOrWindowCall(scope, call);
  }

  private findNearestOwner(
    scope: ExpressionScope | null,
    owners: readonly ExpressionScope[],
  ): ExpressionScope | null {
    if (scope === null) {
      return null;
    }

    const owner = owners.find((candidate) => candidate.query === scope.query);
    return owner ?? this.findNearestOwner(scope.outer, owners);
  }

  private findAggregateLevel(scope: ExpressionScope, call: FuncCall): ExpressionScope | null {
    const level = this.findOwner(scope, call);

    if (level !== null && this.findBuiltinAggregate(scope, call) !== undefined) {
      scope.builtins.recordCall({
        scope,
        call,
        kind: "aggregate",
        levelsUp: scope.depth - level.depth,
      });
    }

    return level;
  }

  private findOwner(scope: ExpressionScope, call: FuncCall): ExpressionScope | null {
    if (callRules.isColumnProjection(scope, call)) {
      return null;
    }

    return this.findInputOwner(scope, [call.args, call.agg_order, call.agg_filter]);
  }

  private findInputOwner(
    scope: ExpressionScope,
    inputs: readonly (object | undefined)[],
  ): ExpressionScope | null {
    const found = ast.collectOutsideSubqueries(inputs);
    const references = found.flatMap(([key, node]) => (key === "ColumnRef" ? [node] : []));
    const subqueries = found.flatMap(([key, node]) => (key === "SubLink" ? [node] : []));
    const read = subqueries.map((sub) => this.listOuterOwners(scope, sub));

    if (read.includes(null)) {
      return null;
    }

    const owners = [
      ...references.map((reference) => scopes.findOwningScope(scope, reference)),
      ...read.flatMap((each) => each ?? []),
    ];

    if (owners.length === 0 || owners.some((owner) => owner?.query === scope.query)) {
      return scope;
    }

    const known = owners.filter((owner) => owner !== null);
    return known.length < owners.length ? null : this.findNearestOwner(scope.outer, known);
  }

  private listOuterOwners(
    scope: ExpressionScope,
    sublink: SubLink,
  ): readonly (ExpressionScope | null)[] | null {
    const select = ast.unwrap(sublink.subselect, "SelectStmt");
    const nestsQuery = NESTED_QUERY.some((tag) => ast.hasNode(select, tag));

    if (ast.isSetOperation(select) || nestsQuery) {
      return null;
    }

    const nested = scopeBuilder.buildExpressionScope({
      statement: ["select", select ?? {}],
      context: scope,
      outer: scope,
    });

    return ast
      .collectNodes(select, "ColumnRef")
      .map((ref) => scopes.findOwningScope(nested, ref))
      .filter((owner) => owner?.query !== nested.query);
  }

  private listArgumentNullabilities(scope: ExpressionScope, call: FuncCall) {
    const inputs = [...(call.args ?? []), ...this.listOrderedSetInputs(call)];
    return inputs.map((arg) => expressionNullability.resolveNullability(scope, arg));
  }

  private listOrderedSetInputs(call: FuncCall): readonly Node[] {
    return call.agg_within_group === undefined ? [] : this.listOrderedNodes(call);
  }

  private listOrderedNodes(call: FuncCall): readonly Node[] {
    return ast.collectNodes(call.agg_order, "SortBy").flatMap((sort) => sort.node ?? []);
  }

  private findEmptyGroupRule(scope: ExpressionScope, call: FuncCall): string | null {
    const level = this.findAggregateLevel(scope, call);

    if (level === null) {
      return "unplaced-aggregate-can-be-null";
    }

    if (scope.countedGroup !== null && scope.countedGroup === level.query) {
      return null;
    }

    if (scopes.hasEmptyGroupingSet(level.query)) {
      return "grouping-sets-can-be-null";
    }

    if ((level.query.groupClause ?? []).length > 0) {
      return null;
    }

    const [item, ...rest] = level.namespace;
    const derived = item?.entry?.body;
    const isSelect = derived?.kind === "select" && rest.length === 0;
    const unfilteredRow = isSelect && this.isYieldingRow(derived);

    if (unfilteredRow && level.query.whereClause === undefined) {
      return null;
    }

    return "empty-group-aggregate-can-be-null";
  }

  private resolveWindowValue({ scope, call, over }: ResolveWindowValueOptions): Nullability | null {
    const rule = WINDOW_FUNCTIONS.get(this.getFunctionName(call));

    if (rule === undefined) {
      return null;
    }

    const args = this.listArgumentNullabilities(this.toAggregateInput(scope, call), call);

    if (this.isFollowingArgs({ scope, rule, args, over })) {
      return expressionNullability.mergeNullability({
        nullClass: "all-args",
        rule: "window-value-nonnull-with-nonnull-args",
        inputs: args,
      });
    }

    return expressionNullability.mergeNullability({
      nullClass: rule.result,
      rule: rule.id,
      inputs: args,
    });
  }

  private isFollowingArgs({ scope, rule, args, over }: IsFollowingArgsOptions): boolean {
    if (WITH_DEFAULT.has(rule.name)) {
      return args.length === 3;
    }

    return FRAME_VALUE.has(rule.name) && this.isCurrentRowInFrame(scope, over);
  }

  private findFrame({ windows, definition, reference }: FindFrameOptions): WindowDef | undefined {
    const options = definition?.frameOptions ?? 0;

    if ((options & FRAME_OPTION.nonDefault) !== 0 || reference === undefined) {
      return definition;
    }

    const named = windows.get(reference);

    if (named === undefined) {
      return undefined;
    }

    const rest = new Map([...windows].filter(([name]) => name !== reference));

    return this.findFrame({
      windows: rest,
      definition: named,
      reference: named?.refname,
    });
  }

  private isCurrentRowInFrame(scope: ExpressionScope, over: WindowDef): boolean {
    const definitions = (scope.query.windowClause ?? []).map((item) => {
      return ast.unwrap(item, "WindowDef");
    });

    const windows = new Map(definitions.map((definition) => [definition?.name, definition]));

    const frame = this.findFrame({
      windows,
      definition: over,
      reference: over.name ?? over.refname,
    });

    const orderKey = this.findOrderKey({
      windows,
      definition: over,
      reference: over.name ?? over.refname,
    });

    const has = (flags: number) => ((frame?.frameOptions ?? 0) & flags) !== 0;
    const { start, end } = CURRENT_ROW_BOUNDS;
    const offsets = has(FRAME_OPTION.range) ? [frame?.startOffset, frame?.endOffset] : [];

    const reachesCurrentRow = offsets.every((offset) => {
      return offset === undefined || !this.canSkipCurrentRow({ scope, offset, orderKey });
    });

    return has(start) && has(end) && !has(EXCLUDES_CURRENT_ROW) && reachesCurrentRow;
  }

  private findOrderKey({ windows, definition, reference }: FindFrameOptions): Node | undefined {
    const [first] = definition?.orderClause ?? [];

    if (first !== undefined || reference === undefined) {
      return ast.unwrap(first, "SortBy")?.node;
    }

    const named = windows.get(reference);
    const rest = new Map([...windows].filter(([name]) => name !== reference));

    return this.findOrderKey({ windows: rest, definition: named, reference: named?.refname });
  }

  private canSkipCurrentRow(options: FrameOffsetOptions): boolean {
    const { offset } = options;
    const text = ast.getStringConstant(ast.unwrap(offset, "TypeCast")?.arg ?? offset);

    return this.isIntervalOffset(options) && (text === null || !intervals.hasOneSign(text));
  }

  private isIntervalOffset({ scope, offset, orderKey }: FrameOffsetOptions): boolean {
    const offsetType = this.findBaseTypeName(scope, offset);

    if (offsetType !== null && offsetType !== "unknown") {
      return offsetType === "interval";
    }

    const keyType = this.findBaseTypeName(scope, orderKey);
    return keyType === null || INTERVAL_OFFSET_KEYS.has(keyType);
  }

  private findBaseTypeName(scope: ExpressionScope, node: Node | undefined): string | null {
    const type = scope.builtins.resolveType(scope, node);
    return isType(type) ? scope.catalog.findBaseType(type).name : null;
  }

  private findAggregateRule(scope: ExpressionScope, call: FuncCall): FunctionRule | undefined {
    if (call.over === undefined) {
      return this.findBuiltinAggregate(scope, call);
    }

    return AGGREGATES.get(this.getFunctionName(call));
  }

  private resolveEmptyInputAggregate({
    scope,
    call,
    rule,
  }: ResolveEmptyInputAggregateOptions): Nullability {
    const { over } = call;

    if (over !== undefined && !this.isCurrentRowInFrame(scope, over)) {
      return buildNullable(rule.id);
    }

    const empty = over === undefined ? this.findEmptyGroupRule(scope, call) : null;

    if (empty !== null) {
      return buildNullable(empty);
    }

    if (!this.isEveryRowAggregated(call)) {
      return buildNullable(rule.id);
    }

    if (rule.result === "empty-input-null") {
      return buildNonnull("nonempty-group-aggregate-never-null");
    }

    return expressionNullability.mergeNullability({
      nullClass: "all-args",
      rule: rule.id,
      inputs: this.listArgumentNullabilities(this.toAggregateInput(scope, call), call),
    });
  }

  private isEveryRowAggregated(call: FuncCall): boolean {
    const filter = call.agg_filter;
    return filter === undefined || ast.unwrap(filter, "A_Const")?.boolval?.boolval === true;
  }

  private toAggregateInput(scope: ExpressionScope, call: FuncCall): ExpressionScope {
    if (call.over !== undefined) {
      return scope.windowInput ?? scope;
    }

    return { ...scope, aggregateInputOf: scope.query };
  }

  private hasOwnedAggregate({ owner, written, node }: HasOwnedAggregateOptions): boolean {
    return ast.listEntries(node).some(([key, value]) => {
      switch (key) {
        case "FuncCall":
          return (
            (this.isAggregateCall(written, value) &&
              this.findAggregateLevel(written, value)?.query === owner.query) ||
            this.hasOwnedAggregate({ owner, written, node: value })
          );
        case "SubLink":
          return (
            this.hasOwnedAggregate({ owner, written, node: value.testexpr }) ||
            this.hasOwnedQueryAggregate({ owner, written, node: value.subselect })
          );
        case "RangeSubselect":
          return this.hasOwnedQueryAggregate({ owner, written, node: value.subquery });
        case "CommonTableExpr":
          return this.hasOwnedQueryAggregate({ owner, written, node: value.ctequery });
        case "JsonArrayAgg":
        case "JsonObjectAgg":
          return (
            this.findJsonAggregateLevel(written, value)?.query === owner.query ||
            this.hasOwnedAggregate({ owner, written, node: value })
          );
        case "ColumnRef":
        case "A_Indirection": {
          const call = this.findFieldCall(written, { [key]: value } as Node);
          return this.hasOwnedAggregate({ owner, written, node: [value, call] });
        }
        default:
          return this.hasOwnedAggregate({ owner, written, node: value });
      }
    });
  }

  private hasOwnedQueryAggregate({ owner, written, node }: HasOwnedQueryAggregateOptions): boolean {
    const select = ast.unwrap(node, "SelectStmt");

    if (select === undefined) {
      return this.hasOwnedAggregate({ owner, written, node });
    }

    if (ast.isSetOperation(select)) {
      const arms = [select.larg, select.rarg].map((arm) => arm && { SelectStmt: arm });

      return (
        this.hasOwnedAggregate({ owner, written, node: select.withClause }) ||
        arms.some((arm) => this.hasOwnedQueryAggregate({ owner, written, node: arm }))
      );
    }

    const nested = scopeBuilder.buildExpressionScope({
      statement: ["select", select],
      context: written,
      outer: written,
    });

    return this.hasOwnedAggregate({ owner, written: nested, node: select });
  }

  private findJsonAggregateLevel(
    scope: ExpressionScope,
    { arg, constructor }: JsonArrayAgg | JsonObjectAgg,
  ): ExpressionScope | null {
    if (constructor?.over !== undefined) {
      return null;
    }

    return this.findInputOwner(scope, [arg, constructor?.agg_order, constructor?.agg_filter]);
  }

  private findFieldCall(scope: ExpressionScope, node: Node): Node | undefined {
    const selection = toFieldSelection(node);

    if (selection === null || this.hasField(scope, selection)) {
      return undefined;
    }

    return { FuncCall: { funcname: ast.buildNames([selection.name]), args: [selection.row] } };
  }

  private hasField(scope: ExpressionScope, { row, name }: FieldSelection): boolean {
    const reference = ast.unwrap(row, "ColumnRef");

    const fields = [...(reference?.fields ?? []), ...ast.buildNames([name])];
    const column = reference && scopes.resolveReference(scope, { ...reference, fields });
    const type = scope.builtins.resolveType(scope, row);

    if ((column !== undefined && column.kind !== "unresolved") || !isType(type)) {
      return true;
    }

    const { relation: oid } = scope.catalog.findBaseType(type);
    const relation = scope.catalog.snapshot.relations.get(oid);
    return relation?.columns.some((each) => each.name === name) ?? false;
  }

  private isEveryRowKept(select: SelectStmt | undefined): boolean {
    const count = select?.limitCount;
    const offset = select?.limitOffset;
    const isUnlimited = (node: Node | undefined) => node === undefined || ast.isNullConstant(node);
    const countKeeps = isUnlimited(count) || (ast.getIntegerConstant(count) ?? 0) >= 1;
    return countKeeps && (isUnlimited(offset) || ast.getIntegerConstant(offset) === 0);
  }

  private isOneRowKept(scope: ExpressionScope): boolean {
    const select = scope.query;
    const grouped = (select.groupClause ?? []).length > 0 || select.havingClause !== undefined;

    return (
      !ast.isSetOperation(select) &&
      !grouped &&
      this.isEveryRowKept(select) &&
      scope.setReturningCalls.length === 0
    );
  }

  private isUnfiltered(select: SelectStmt | undefined): boolean {
    return select?.fromClause === undefined && select?.whereClause === undefined;
  }

  private isYieldingRow(scope: ExpressionScope | undefined): boolean {
    const select = scope?.query;

    if (scope === undefined || !ast.isSetOperation(select)) {
      return scope !== undefined && this.isOneRowKept(scope) && this.isUnfiltered(select);
    }

    const arms = (["larg", "rarg"] as const).map((key) => scopes.findArmScope(scope, key));

    return (
      select?.op === "SETOP_UNION" &&
      this.isEveryRowKept(select) &&
      arms.some((arm) => this.isYieldingRow(arm))
    );
  }

  hasExactlyOneRow(scope: ExpressionScope): boolean {
    const known = this.oneRowScopes.get(scope) ?? this.checkExactlyOneRow(scope);
    this.oneRowScopes.set(scope, known);
    return known;
  }

  private checkExactlyOneRow(scope: ExpressionScope): boolean {
    if (scope.kind === "insert") {
      return this.isOneRowInsert(scope);
    }

    if (!this.isOneRowKept(scope)) {
      return false;
    }

    return (
      this.isAggregated(scope) ||
      (scope.query.whereClause === undefined &&
        scope.namespace.every((item) => this.isOneRowItem(item)))
    );
  }

  private isAggregated(scope: ExpressionScope): boolean {
    const { targetList, sortClause, distinctClause, windowClause } = scope.query;
    const node = [targetList, sortClause, distinctClause, windowClause];

    return this.hasOwnedAggregate({ owner: scope, written: scope, node });
  }

  private isOneRowItem({ entry }: NamespaceItem): boolean {
    const body = entry?.body ?? null;
    return body !== null && this.hasExactlyOneRow(body);
  }

  private isOneRowInsert(scope: ExpressionScope): boolean {
    const source = ast.unwrap(scope.query.selectStmt, "SelectStmt");
    const body = scope.bodies.find((each) => each.query === source);
    const isOneRow = source === undefined || (body !== undefined && this.hasExactlyOneRow(body));
    return isOneRow && isEveryRowInserted(scope.catalog, scope.query);
  }
}

export const aggregates = new AggregateNullabilityResolver();

export const SINGLE_ROW: ReadonlySet<string | null> = new Set<string | null>(
  functionRules.map((rule) => rule.name).filter((name) => !SET_RETURNING.has(name)),
);

const AGGREGATES = new Map(aggregateRules.map((rule) => [rule.name, rule]));

const ORDERED_SET = new Set([
  "percentile_cont",
  "percentile_disc",
  "mode",
  "rank",
  "dense_rank",
  "percent_rank",
  "cume_dist",
]);

function toFieldSelection(node: Node): FieldSelection | null {
  const reference = ast.unwrap(node, "ColumnRef");
  const indirection = ast.unwrap(node, "A_Indirection");
  const steps = reference?.fields ?? indirection?.indirection ?? [];
  const name = ast.getSval(steps.at(-1));
  const rest = steps.slice(0, -1);

  if (name === undefined || (reference !== undefined && rest.length === 0)) {
    return null;
  }

  if (reference !== undefined) {
    return { row: { ColumnRef: { ...reference, fields: rest } }, name };
  }

  const arg = indirection?.arg;
  const row = rest.length === 0 ? arg : { A_Indirection: { ...indirection, indirection: rest } };
  return row === undefined ? null : { row, name };
}

const NESTED_QUERY = ["SubLink", "RangeSubselect", "CommonTableExpr"] as const;

const WINDOW_FUNCTIONS = new Map(windowRules.map((rule) => [rule.name, rule]));
const WITH_DEFAULT = new Set(["lag", "lead"]);
const FRAME_VALUE = new Set(["first_value", "last_value"]);

const FRAME_OPTION = {
  nonDefault: 0x1,
  range: 0x2,
  startUnboundedPreceding: 0x20,
  endUnboundedFollowing: 0x100,
  startCurrentRow: 0x200,
  endCurrentRow: 0x400,
  startOffsetPreceding: 0x800,
  endOffsetFollowing: 0x4000,
  excludeCurrentRow: 0x8000,
  excludeGroup: 0x10000,
};

const CURRENT_ROW_BOUNDS = {
  start:
    FRAME_OPTION.startUnboundedPreceding |
    FRAME_OPTION.startCurrentRow |
    FRAME_OPTION.startOffsetPreceding,
  end:
    FRAME_OPTION.endUnboundedFollowing |
    FRAME_OPTION.endCurrentRow |
    FRAME_OPTION.endOffsetFollowing,
};

const INTERVAL_OFFSET_KEYS = new Set(["date", "time", "timetz", "timestamp", "timestamptz"]);

const EXCLUDES_CURRENT_ROW = FRAME_OPTION.excludeCurrentRow | FRAME_OPTION.excludeGroup;

const EMPTY_INPUT: ReadonlySet<string> = new Set([
  "empty-input-null",
  "empty-or-all-null-input-null",
]);
