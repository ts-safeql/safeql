import type {
  Alias,
  CaseExpr,
  ColumnDef,
  ColumnRef,
  CommonTableExpr,
  FuncCall,
  JoinExpr,
  JsonTable,
  JsonTableColumn,
  Node,
  ParseResult,
  RangeFunction,
  RangeSubselect,
  RangeTableFunc,
  RangeVar,
  ResTarget,
  SubLink,
  TypeCast,
  TypeName,
  WithClause,
} from "@pgsql/types";
import {
  SYSTEM_SCHEMAS,
  type CatalogRelation,
  type CatalogRelationColumn,
  type CatalogSnapshot,
  type CatalogSnapshotAccessor,
  type CatalogType,
  type FunctionBody,
  type FunctionRow,
} from "./catalog";
import { type JoinNode, type JoinTree, type Nulling, joins } from "./joins";
import {
  ARGUMENTS,
  SYSTEM_COLUMNS,
  type ArgType,
  type ColumnSource,
  type DerivedNullability,
  type ExpressionScope,
  type Origin,
  isType,
  scopes,
} from "./scope";
import { UNCOMPARED, ast, type Query, type Statement } from "./ast";
import { callRules } from "./calls";
import { aggregates } from "./aggregates";
import { SET_RETURNING, type Nullability, UNPROVEN, buildNonnull } from "./rules";
import { type InsertedLookup, createInsertedLookup, resolveRuleReturning } from "./rule-returning";
import { type Writes, buildStatementWrites, buildUnchangedColumns } from "./writes";
import { CatalogBuiltinResolver } from "./builtins";
import { type ConflictRows, listWrittenKeys } from "./returned-writes";
import { quoteIdentifier } from "./sql-text";
import type { Oid, ParameterTypeFacts, StatementKind } from "./types";
import type { ColumnOrigin } from "../render/render";
import type { Parser } from "./engine";

export interface RangeColumn {
  readonly name: string | null;
  readonly attnum: number;
  readonly origin: Origin;
  readonly stored: CatalogRelationColumn | null;
  readonly source: ColumnSource | null;
  readonly fromFunctionBody: boolean;
  readonly rowField: boolean;
}

export interface RangeEntry {
  readonly id: string;
  readonly name: string;
  readonly relation: CatalogRelation | null;
  readonly columns: readonly RangeColumn[];
  readonly complete: boolean;
  readonly nulledBy: readonly Nulling[];
  readonly body: ExpressionScope | null;
}

export interface SlotTarget {
  readonly entry: RangeEntry;
  readonly column: RangeColumn;
}

export interface Slot {
  readonly name: string | null;
  readonly target: SlotTarget | null;
}

export interface WithQuery {
  readonly name: string;
  readonly columns: readonly RangeColumn[];
  readonly complete: boolean;
  readonly body: ExpressionScope | null;
}

export interface NamespaceItem {
  readonly name: string | null;
  readonly entry: RangeEntry | null;
  readonly slots: readonly Slot[];
  readonly complete: boolean;
  readonly columnsVisible: boolean;
}

interface Context {
  readonly snapshot: CatalogSnapshot;
  readonly catalog: CatalogSnapshotAccessor;
  readonly params: readonly ParameterTypeFacts[];
  readonly builtins: CatalogBuiltinResolver;
  readonly derived: DerivedNullability;
  readonly parser: Parser | null;
  readonly unreadViews: Set<Oid>;
}

interface BuildExpressionScopeOptions {
  readonly statement: Statement;
  readonly context: Context;
  readonly outer?: ExpressionScope | null;
}

export interface Output {
  readonly columns: readonly RangeColumn[];
  readonly complete: boolean;
}

interface BuildTargetColumnOptions {
  readonly scope: ExpressionScope;
  readonly target: ResTarget | undefined;
  readonly index: number;
}

interface BuildSlotColumnOptions {
  readonly scope: ExpressionScope;
  readonly slot: Slot;
  readonly index: number;
}

interface Base {
  readonly snapshot: CatalogSnapshot;
  readonly catalog: CatalogSnapshotAccessor;
  readonly params: readonly ParameterTypeFacts[];
  readonly builtins: CatalogBuiltinResolver;
  readonly derived: DerivedNullability;
  readonly parser: Parser | null;
  readonly unreadViews: Set<Oid>;
  readonly outer: ExpressionScope | null;
  readonly depth: number;
  readonly ctes: readonly WithQuery[];
  readonly aggregateInputOf?: Query | null;
  readonly countedGroup?: Query | null;
  readonly enclosingFunctions?: readonly Oid[];
  readonly searchPath?: readonly string[];
  readonly searchPathSetting?: readonly string[];
  readonly user?: string;
}

interface Walk {
  readonly level: ExpressionScope;
  readonly bodies: ExpressionScope[];
  next: number;
}

type WalkedStatement = {
  walk: Walk;
  statement: Statement;
  inner: Base;
};

interface StatementRows {
  readonly old: NamespaceItem | null;
  readonly modified: readonly NamespaceItem[];
  readonly updated: readonly NamespaceItem[];
  readonly sources: readonly NamespaceItem[];
  readonly conflict: ConflictRows | null;
  readonly inserted: InsertedLookup | undefined;
}

interface ApplyNullRejectionsOptions {
  readonly scope: ExpressionScope;
  readonly trees: readonly JoinTree[];
  readonly kind: StatementKind;
  readonly rows: StatementRows;
}

interface BuildWithQueryOptions {
  readonly definition: CommonTableExpr | undefined;
  readonly recursive: boolean;
  readonly build: (self: WithQuery | null) => ExpressionScope;
}

interface BuildRecursiveQueryColumnsOptions {
  readonly name: string;
  readonly body: ExpressionScope;
  readonly named: readonly RangeColumn[];
  readonly rebuild: (self: WithQuery) => ExpressionScope;
}

interface BuildBoundQueryOptions {
  readonly name: string;
  readonly columns: readonly RangeColumn[];
  readonly sources: readonly (ColumnSource | null)[];
}

interface BuildReturningRowsOptions {
  readonly walk: Walk;
  readonly kind: StatementKind;
  readonly body: Query;
  readonly taken: NamespaceItem[];
  readonly writes: Writes;
}

type Place = Readonly<{
  nulledBy: readonly Nulling[];
  left: readonly NamespaceItem[];
  writes?: Writes;
  inserted?: InsertedLookup;
}>;

interface BuildFromItemOptions {
  readonly walk: Walk;
  readonly node: Node | undefined;
  readonly place: Place;
}

interface Placed {
  readonly item: NamespaceItem;
  readonly members: readonly NamespaceItem[];
  readonly tree: JoinTree;
}

interface BuildJoinItemOptions {
  readonly walk: Walk;
  readonly join: JoinExpr;
  readonly place: Place;
}

interface BuildRangeVarItemOptions {
  readonly walk: Walk;
  readonly rangeVar: RangeVar | undefined;
  readonly place: Place;
  readonly kind?: StatementKind;
}

interface ResolveViewOutputOptions {
  readonly level: ExpressionScope;
  readonly relation: CatalogRelation;
  readonly kind: StatementKind;
}

interface BuildStoredColumnsOptions {
  readonly level: ExpressionScope;
  readonly relation: CatalogRelation;
  readonly inherited: boolean;
  readonly output: Output | null;
  readonly place: Place;
  readonly ruled: readonly ColumnSource[] | null;
}

interface FindGenerationProofOptions {
  readonly level: ExpressionScope;
  readonly relation: CatalogRelation | undefined;
  readonly name: string;
  readonly inherited: boolean;
}

interface ResolveGenerationNullabilityOptions {
  readonly level: ExpressionScope;
  readonly relation: CatalogRelation;
  readonly column: CatalogRelationColumn;
}

interface BuildSubselectItemOptions {
  readonly walk: Walk;
  readonly subselect: RangeSubselect;
  readonly place: Place;
}

interface BuildFunctionItemOptions {
  readonly walk: Walk;
  readonly body: RangeFunction;
  readonly place: Place;
}

interface FromCall {
  readonly node: Node | undefined;
  readonly defined: readonly ColumnDef[];
}

interface BuildFunctionColumnsOptions {
  readonly scope: ExpressionScope;
  readonly body: RangeFunction;
  readonly calls: readonly FromCall[];
  readonly name: string | null;
}

interface ResolveProducedColumnsOptions {
  readonly scope: ExpressionScope;
  readonly node: Node | undefined;
  readonly name: string | null;
  readonly defined: readonly ColumnDef[];
}

interface ListResultNamesOptions {
  readonly scope: ExpressionScope;
  readonly row: FunctionRow | null;
  readonly name: string | null;
}

interface ListBodyColumnsOptions {
  readonly scope: ExpressionScope;
  readonly call: FuncCall;
  readonly row: FunctionRow | null;
  readonly names: readonly (string | null)[];
}

interface FunctionResult {
  readonly columns: readonly (ColumnSource | null)[];
  readonly value: ColumnSource | null;
}

type FunctionRead = FunctionResult | null;

interface ReadFunctionOptions {
  readonly scope: ExpressionScope;
  readonly call: FuncCall;
  readonly row: FunctionRow;
  readonly body: FunctionBody;
}

interface BuildFunctionReadOptions {
  readonly scope: ExpressionScope;
  readonly row: FunctionRow;
  readonly body: FunctionBody;
  readonly args: readonly ColumnSource[];
}

interface BuildFunctionResultOptions {
  readonly scope: ExpressionScope;
  readonly row: FunctionRow;
  readonly body: FunctionBody;
  readonly args: readonly ColumnSource[];
  readonly tree: ParseResult;
}

interface BuildReadKeyOptions {
  readonly scope: ExpressionScope;
  readonly row: FunctionRow;
  readonly args: unknown;
}

interface ListWholeRowFieldsOptions {
  readonly scope: Base;
  readonly row: FunctionRow;
  readonly columns: readonly (ColumnSource | null)[];
}

interface BuildArgumentScopeOptions {
  readonly base: Base;
  readonly row: FunctionRow;
  readonly body: FunctionBody;
  readonly args: readonly ColumnSource[];
}

interface ToTypeCastOptions {
  readonly scope: ExpressionScope;
  readonly node: Node;
  readonly oid: Oid;
}

interface BuildNumberedScopeOptions {
  readonly base: Base;
  readonly name: string;
  readonly names: readonly string[];
  readonly sources: readonly (ColumnSource | null)[];
}

type Produced = readonly (readonly [
  name: string | null,
  source: ColumnSource | null,
  field?: CatalogRelationColumn | null,
  fromFunctionBody?: boolean,
])[];

interface IsKeyedRowsOptions {
  readonly scope: ExpressionScope;
  readonly call: FuncCall;
  readonly row: FunctionRow | null;
  readonly name: string | null;
}

type TableFunction = RangeTableFunc | JsonTable | JsonTableColumn;

interface BuildTableFunctionItemOptions {
  readonly walk: Walk;
  readonly body: RangeTableFunc | JsonTable;
  readonly place: Place;
}

interface Leaf {
  readonly relation: CatalogRelation | null;
  readonly columns: readonly RangeColumn[];
  readonly complete: boolean;
  readonly body: ExpressionScope | null;
}

interface BuildLeafOptions {
  readonly walk: Walk;
  readonly name: string | null;
  readonly alias: Alias | undefined;
  readonly entry: Leaf;
  readonly place: Place;
}

interface ApplyColumnNamesOptions {
  readonly columns: readonly RangeColumn[];
  readonly complete: boolean;
  readonly names: readonly (string | undefined)[];
}

interface BuildColumnOptions {
  readonly name: string | null;
  readonly index: number;
  readonly origin: Origin;
  readonly source: ColumnSource | null;
}

class ExpressionScopeBuilder {
  buildExpressionScope({
    statement,
    context,
    outer = null,
  }: BuildExpressionScopeOptions): ExpressionScope {
    const depth = outer === null ? 0 : outer.depth + 1;
    return this.buildScope(statement, { ...context, outer, depth, ctes: outer?.ctes ?? [] });
  }

  getSubqueryTarget(scope: ExpressionScope, sublink: SubLink | undefined) {
    const select = ast.unwrap(sublink?.subselect, "SelectStmt");
    const [target, ...rest] = select?.targetList ?? [];
    const value = ast.unwrap(target, "ResTarget")?.val;

    const buildInnerScope = () => {
      return this.buildExpressionScope({
        statement: ["select", select ?? {}],
        context: scope,
        outer: scope,
      });
    };

    return {
      select,
      value,
      single: target !== undefined && rest.length === 0,
      inner: buildInnerScope,
    };
  }

  findSubqueryColumn(scope: ExpressionScope, sublink: SubLink) {
    const { inner, sources } = this.listSubqueryColumns(scope, sublink);
    const [source = null] = sources;
    return { inner, source };
  }

  listSubqueryColumns(scope: ExpressionScope, sublink: SubLink) {
    const inner = this.getSubqueryTarget(scope, sublink).inner();
    const sources = this.buildOutputColumns(inner).columns.map((column) => column.source);
    return { inner, sources };
  }

  buildOutputColumns(scope: ExpressionScope): Output {
    const { query } = scope;

    if (ast.isSetOperation(query)) {
      return this.buildSetOperationColumns(scope);
    }

    const lists = query.valuesLists ?? [];

    return lists.length > 0
      ? this.buildValuesColumns(scope, lists)
      : this.buildTargetColumns(scope);
  }

  resolveFunctionSource(scope: ExpressionScope, call: FuncCall): ColumnSource | null {
    const name = ast.getBuiltinName(call.funcname);
    const args = call.args ?? [];
    const [array] = args;

    if (name === null || !scope.builtins.isBuiltinCall(scope, call)) {
      return null;
    }

    if (SET_RETURNING.has(name)) {
      return { kind: "expression", scope, node: { FuncCall: call } };
    }

    return name === "unnest" && args.length === 1 ? { kind: "elements", scope, array } : null;
  }

  private buildSetOperationColumns(scope: ExpressionScope): Output {
    const left = this.findArmOutput(scope, "larg") ?? { columns: [], complete: false };

    const columns = left.columns.map((found, index) => {
      return this.buildColumn({
        name: found.name,
        index,
        origin: null,
        source: { kind: "setop", scope, index },
      });
    });

    return { ...left, columns };
  }

  private buildValuesColumns(scope: ExpressionScope, lists: readonly Node[]): Output {
    const rows = lists.map((row) => {
      return this.listRowValues(scope, ast.unwrap(row, "List")?.items ?? []);
    });

    if (!rows.every((row) => row !== null)) {
      return { columns: [], complete: false };
    }

    const [first = []] = rows;

    const columns = first.map((_, index) => {
      const nodes = rows.map((row) => row[index]);

      return this.buildColumn({
        name: `column${index + 1}`,
        index,
        origin: "computed",
        source: { kind: "values", scope, nodes },
      });
    });

    return { columns, complete: true };
  }

  private buildTargetColumns(scope: ExpressionScope): Output {
    const targets = (ast.getTargetList(scope.query) ?? []).map((node) => {
      return ast.unwrap(node, "ResTarget");
    });

    const columns: RangeColumn[] = [];

    for (const target of targets) {
      const starred = scopes.findStarredItems(scope, ast.unwrap(target?.val, "ColumnRef"));

      const fields = ast.isFieldStar(target?.val)
        ? this.listStarFields(scope, target?.val)
        : [target];

      if (fields === null || starred?.some((item) => !item.complete)) {
        return { columns, complete: false };
      }

      for (const field of starred === null ? fields : []) {
        columns.push(this.buildTargetColumn({ scope, target: field, index: columns.length }));
      }

      for (const slot of (starred ?? []).flatMap((item) => item.slots)) {
        columns.push(this.buildSlotColumn({ scope, slot, index: columns.length }));
      }
    }

    return { columns, complete: true };
  }

  private listRowValues(scope: ExpressionScope, items: readonly Node[]) {
    const expanded = items.map((item) => {
      return ast.isFieldStar(item) ? this.listStarFields(scope, item) : [{ val: item }];
    });

    return expanded.every((fields) => fields !== null)
      ? expanded.flat().flatMap((field) => field.val ?? [])
      : null;
  }

  private listStarFields(
    scope: ExpressionScope,
    node: Node | undefined,
  ): readonly ResTarget[] | null {
    const { arg, indirection = [] } = ast.unwrap(node, "A_Indirection") ?? {};
    const path = indirection.slice(0, -1);
    const composite = path.length === 0 ? arg : { A_Indirection: { arg, indirection: path } };
    const type = scope.builtins.resolveType(scope, composite);
    const relation = isType(type) ? scope.catalog.findBaseType(type).relation : 0;

    const fields = scope.snapshot.relations.get(relation)?.columns.map(({ name }) => {
      return {
        name,
        val: { A_Indirection: { arg, indirection: [...path, { String: { sval: name } }] } },
      };
    });

    return fields ?? null;
  }

  private buildTargetColumn({ scope, target, index }: BuildTargetColumnOptions) {
    const node = target?.val;
    const origin = scopes.resolveOrigin(scope, node);
    const [name = null] = resolveTargetName(target) ?? [];
    return this.buildColumn({ name, index, origin, source: { kind: "expression", scope, node } });
  }

  private buildSlotColumn({ scope, slot, index }: BuildSlotColumnOptions) {
    const origin = slot.target?.column.origin ?? null;

    return this.buildColumn({
      name: slot.name,
      index,
      origin,
      source: { kind: "slot", scope, slot },
    });
  }

  private buildScope([kind, body]: Statement, base: Base): ExpressionScope {
    const own = this.buildWithQueries(body.withClause, base);

    const level = {
      ...base,
      ctes: own.ctes,
      kind,
      query: body,
      setReturningCalls: [],
      namespace: [],
      bodies: [],
    };

    const empty = {
      narrowed: new Map(),
      grouped: new Set<string>(),
      windowInput: null,
      joinTypes: new Map(),
      rejectedByWhere: [],
      aggregateInputOf: base.aggregateInputOf ?? null,
      countedGroup: base.countedGroup ?? null,
      enclosingFunctions: base.enclosingFunctions ?? [],
      searchPath: base.searchPath ?? base.snapshot.searchPath,
      searchPathSetting: base.searchPathSetting ?? base.snapshot.searchPathSetting,
      user: base.user ?? base.snapshot.user,
    };

    const walk: Walk = { level: { ...level, ...empty }, bodies: [...own.bodies], next: 0 };
    const inner = { ...base, ctes: own.ctes, depth: base.depth + 1 };

    const { namespace, trees, rows } = this.buildNamespace({
      walk,
      statement: [kind, body],
      inner,
    });
    const arms = kind === "select" && ast.isSetOperation(body) ? [body.larg, body.rarg] : [];

    for (const arm of arms) {
      walk.bodies.push(this.buildScope(["select", arm ?? {}], inner));
    }

    const built = { ...level, namespace, bodies: walk.bodies, ...empty };
    const setReturningCalls = aggregates.listRowSources(built, body.targetList);
    const scope = { ...built, setReturningCalls };
    return this.applyNullRejections({ scope, trees, kind, rows });
  }

  private buildNamespace({ walk, statement, inner }: WalkedStatement) {
    const [kind, body] = statement;
    const trees: JoinTree[] = [];
    const inserted = this.createSourceLookup({ walk, statement, inner });
    const writes = buildStatementWrites({ catalog: walk.level.catalog, kind, body });
    const target = { ...TOP, writes, inserted };
    const modifies = MODIFIES_RELATION.has(kind);

    const modified = modifies
      ? [this.buildRangeVarItem({ walk, rangeVar: body.relation, place: target, kind })]
      : [];

    const sources: NamespaceItem[] = [];

    for (const node of this.listFromItems(kind, body)) {
      const left = [...modified, ...sources];
      const placed = this.buildFromItem({ walk, node, place: { ...TOP, left } });
      sources.push(placed.item, ...placed.members);
      trees.push(placed.tree);
    }

    const merges = body.mergeWhenClauses !== undefined;
    const taken = merges ? [...sources, ...modified] : [...modified, ...sources];
    const returning = modifies ? this.buildReturningRows({ walk, kind, body, taken, writes }) : [];
    const old = returning.find(({ row }) => row === "OLD")?.item ?? null;
    const updated = returning.flatMap(({ row, item }) => (row === "NEW" ? [item] : []));
    const conflict = this.buildConflictRows(walk, body);
    const rows = { old, modified, updated, sources, conflict, inserted };
    return { namespace: [...taken, ...returning.map(({ item }) => item)], trees, rows };
  }

  private buildConflictRows(walk: Walk, body: Query): ConflictRows | null {
    if (body.onConflictClause?.action !== "ONCONFLICT_UPDATE") {
      return null;
    }

    const row = { walk, rangeVar: body.relation, place: TOP, kind: "insert" } as const;
    const excluded = { ...this.buildRangeVarItem(row), name: "excluded", columnsVisible: false };
    return { stored: this.buildRangeVarItem(row), excluded };
  }

  private createSourceLookup({ walk, statement: [kind, body], inner }: WalkedStatement) {
    const source = body.selectStmt;

    const sourceBody =
      source === undefined ? undefined : this.buildScope(ast.toStatement(source), inner);

    if (sourceBody !== undefined) {
      walk.bodies.push(sourceBody);
    }

    let output: Output | undefined;

    const getSourceOutput = () => {
      output ??= sourceBody === undefined ? undefined : this.buildOutputColumns(sourceBody);
      return output;
    };

    return kind === "insert" ? createInsertedLookup(body, getSourceOutput) : undefined;
  }

  private listFromItems(kind: StatementKind, body: Query): readonly Node[] {
    switch (kind) {
      case "insert":
      case "command":
        return [];
      case "delete":
        return body.usingClause ?? [];
      case "select":
      case "update":
        return body.fromClause ?? [];
    }
  }

  private applyNullRejections({ scope, trees, kind, rows }: ApplyNullRejectionsOptions) {
    const listKeysRejectedBy = (join: JoinNode) => {
      const on = { ...scope, namespace: join.namespace };
      return [...callRules.listNullRejected(on, join.quals), ...joins.listUsingRejected(on, join)];
    };

    const where = callRules.listNullRejected(scope, scope.query.whereClause);
    const joinTypes = joins.tightenJoinTypes({ trees, where, rejectedBy: listKeysRejectedBy });

    const reduced = {
      ...scope,
      rejectedByWhere: where,
      joinTypes: joins.resolveSelfMatchedJoinTypes({ ...scope, joinTypes }, trees),
    };

    const joined = joins.collectInnerJoinRejected({
      trees,
      joinTypes: reduced.joinTypes,
    });

    const matched = scopes.addNarrowedKeys({ scope: reduced, keys: joined, by: "join-on" });

    if (kind !== "select") {
      const unchanged = this.hideChangedColumns(scope);
      const before = this.showOldRow(scope, rows.old);
      const read = before === null ? [unchanged] : [unchanged, before];
      const keys = read.flatMap((row) => callRules.listNullRejected(row, scope.query.whereClause));
      const filtered = scopes.addNarrowedKeys({ scope: matched, keys, by: "where" });
      const stored = this.showOldRow(filtered, rows.old);
      const written = listWrittenKeys({ ...rows, scope: filtered, before: stored });
      return scopes.addNarrowedKeys({ scope: filtered, keys: written, by: "write" });
    }

    const narrowed = scopes.addNarrowedKeys({ scope: matched, keys: where, by: "where" });

    const having = callRules.listNullRejected(scope, scope.query.havingClause);
    const grouped = scopes.addNarrowedKeys({ scope: narrowed, keys: having, by: "having" });
    const group = aggregates.findHavingGroup(grouped);
    return group === null ? grouped : { ...grouped, countedGroup: group };
  }

  private hideChangedColumns(scope: ExpressionScope): ExpressionScope {
    const [target, ...rest] = scope.namespace;
    const unchanged = buildUnchangedColumns({ ...scope, body: scope.query });

    const isUnchanged = ({ target: found }: Slot) => {
      const stored = found?.column.stored ?? null;
      return found?.entry.nulledBy.length === 0 && stored !== null && unchanged(stored);
    };

    if (target === undefined) {
      return scope;
    }

    const slots = target.slots.map((slot) => {
      return isUnchanged(slot) ? slot : { ...slot, target: null };
    });

    const system = SYSTEM_COLUMNS.map((name) => ({ name, target: null }));
    return { ...scope, namespace: [{ ...target, slots: [...slots, ...system] }, ...rest] };
  }

  private showOldRow(scope: ExpressionScope, old: NamespaceItem | null): ExpressionScope | null {
    const [target, ...rest] = scope.namespace;
    const relation = scope.catalog.findRangeRelation(scope.query.relation);
    const ruled = relation === null || relation.insteadOf.includes(scope.kind);

    if (target === undefined || old === null || ruled) {
      return null;
    }

    const system = SYSTEM_COLUMNS.map((name) => ({ name, target: null }));
    const row = { ...target, entry: old.entry, slots: [...old.slots, ...system] };
    return { ...scope, namespace: [row, ...rest] };
  }

  private buildWithQueries(withClause: WithClause | undefined, base: Base) {
    const definitions = (withClause?.ctes ?? []).map((cte) => ast.unwrap(cte, "CommonTableExpr"));
    const recursive = withClause?.recursive === true;

    const placeholders = (recursive ? definitions : []).map((definition) => ({
      name: String(definition?.ctename),
      columns: [],
      complete: false,
      body: null,
    }));

    const own: WithQuery[] = [];

    for (const definition of definitions) {
      const statement = ast.toStatement(definition?.ctequery);
      const visible = [...own];

      const build = (self: WithQuery | null) => {
        const ctes = [...(self === null ? [] : [self]), ...visible, ...placeholders, ...base.ctes];
        return this.buildScope(statement, { ...base, ctes, depth: base.depth + 1 });
      };

      own.push(this.buildWithQuery({ definition, recursive, build }));
    }

    return { ctes: [...own, ...base.ctes], bodies: own.flatMap((cte) => cte.body ?? []) };
  }

  private buildWithQuery({ definition, recursive, build }: BuildWithQueryOptions): WithQuery {
    const name = String(definition?.ctename);
    const body = build(null);
    const output = this.buildOutputColumns(body);
    const names = ast.listNames(definition?.aliascolnames);

    const named = this.applyColumnNames({
      columns: output.columns,
      complete: output.complete,
      names,
    });

    const reads = recursive ? ast.collectNodes(definition?.ctequery, "RangeVar") : [];

    const columns = reads.some(({ schemaname, relname }) => !schemaname && relname === name)
      ? this.buildRecursiveQueryColumns({ name, body, named, rebuild: build })
      : named;

    const added = this.buildTraversalColumns(definition, columns.length);
    return { name, columns: [...columns, ...added], complete: output.complete, body };
  }

  private buildRecursiveQueryColumns({
    name,
    body,
    named,
    rebuild,
  }: BuildRecursiveQueryColumnsOptions): readonly RangeColumn[] {
    const anchor = this.findArmOutput(body, "larg");

    if (body.query.op !== "SETOP_UNION") {
      return named.map((found) => ({ ...found, origin: null }));
    }

    if (anchor === null || !anchor.complete) {
      return named.map((found) => ({ ...found, origin: null, source: null }));
    }

    const resolveStepSources = (bound: readonly (ColumnSource | null)[]) => {
      return (
        this.findArmOutput(
          rebuild(this.buildBoundQuery({ name, columns: named, sources: bound })),
          "rarg",
        )?.columns ?? []
      ).map((found) => found.source);
    };

    const sources = anchor.columns.map((found) => found.source);

    return named.map((found, index) => ({
      ...found,
      origin: null,
      source: { kind: "recursive", scope: body, anchor: sources, step: resolveStepSources, index },
    }));
  }

  private buildBoundQuery({ name, columns, sources }: BuildBoundQueryOptions) {
    const bound = columns.map((found, index): RangeColumn => {
      return { ...found, origin: null, stored: null, source: sources[index] ?? null };
    });

    return { name, columns: bound, complete: true, body: null };
  }

  private findArmOutput(body: ExpressionScope, key: "larg" | "rarg"): Output | null {
    const arm = scopes.findArmScope(body, key);
    return arm === undefined ? null : this.buildOutputColumns(arm);
  }

  private buildTraversalColumns(
    definition: CommonTableExpr | undefined,
    width: number,
  ): readonly RangeColumn[] {
    const search = definition?.search_clause;
    const cycle = definition?.cycle_clause;
    const marks = [cycle?.cycle_mark_value, cycle?.cycle_mark_default];

    const added = [
      [search?.search_seq_column, NEVER_NULL],
      [
        cycle?.cycle_mark_column,
        marks.some((mark) => ast.isNullConstant(mark)) ? null : NEVER_NULL,
      ],
      [cycle?.cycle_path_column, NEVER_NULL],
    ] as const;

    return added
      .flatMap(([name, source]) => (typeof name === "string" ? [{ name, source }] : []))
      .map(({ name, source }, index) => {
        return this.buildColumn({ name, index: width + index, origin: "computed", source });
      });
  }

  private buildReturningRows({ walk, kind, body, taken, writes }: BuildReturningRowsOptions) {
    const actions = ast
      .collectNodes(body.mergeWhenClauses, "MergeWhenClause")
      .flatMap((clause) => clause.commandType ?? []);

    const commands = actions.length > 0 ? actions : [`CMD_${kind.toUpperCase()}`];
    const options = ast.collectNodes(body.returningClause, "ReturningOption");

    return (["OLD", "NEW"] as const).flatMap((row) => {
      const option = options.find((found) => found.option === `RETURNING_OPTION_${row}`);
      const name = option === undefined ? row.toLowerCase() : String(option.value);

      if (option === undefined && taken.some((item) => item.name === name)) {
        return [];
      }

      const absent = commands.includes(row === "OLD" ? "CMD_INSERT" : "CMD_DELETE");

      const nulledBy = absent ? ABSENT_ROW : [];
      const place = { ...TOP, nulledBy, writes: row === "NEW" ? writes : undefined };

      const item = this.buildRangeVarItem({ walk, rangeVar: body.relation, place, kind });

      return [{ row, item: { ...item, name, columnsVisible: false } }];
    });
  }

  private buildFromItem({ walk, node, place }: BuildFromItemOptions): Placed {
    const [key, body] = ast.getEntry(node);

    switch (key) {
      case "JoinExpr":
        return this.buildJoinItem({ walk, join: body, place });
      case "RangeTableSample":
        return this.buildFromItem({ walk, node: body.relation, place });
      case "RangeVar":
        return this.toPlacedLeaf(this.buildRangeVarItem({ walk, rangeVar: body, place }));
      case "RangeSubselect":
        return this.toPlacedLeaf(this.buildSubselectItem({ walk, subselect: body, place }));
      case "RangeTableFunc":
      case "JsonTable":
        return this.toPlacedLeaf(this.buildTableFunctionItem({ walk, body, place }));
      case "RangeFunction":
        return this.toPlacedLeaf(this.buildFunctionItem({ walk, body, place }));
      default:
        return this.toPlacedLeaf(this.buildFunctionItem({ walk, body: {}, place }));
    }
  }

  private toPlacedLeaf(item: NamespaceItem): Placed {
    return {
      item,
      members: [],
      tree: { kind: "leaf", entries: item.entry ? [item.entry.id] : [] },
    };
  }

  private buildJoinItem({ walk, join, place }: BuildJoinItemOptions): Placed {
    const { nulledBy, left } = place;
    const type = String(join.jointype);

    const listSideNullings = (side: "left" | "right") => {
      return joins.addNulling({ outer: nulledBy, join, type, side });
    };

    const leftPlace = { nulledBy: listSideNullings("left"), left };

    const leftSide = this.buildFromItem({ walk, node: join.larg, place: leftPlace });

    const leftItems = [leftSide.item, ...leftSide.members];
    const rightPlace = { nulledBy: listSideNullings("right"), left: [...left, ...leftItems] };

    const rightSide = this.buildFromItem({ walk, node: join.rarg, place: rightPlace });
    const quals = join.quals;
    const sides = [leftSide.item, rightSide.item];
    const subtrees = { left: leftSide.tree, right: rightSide.tree };
    const namespace = [...leftItems, rightSide.item, ...rightSide.members];
    const tree = { kind: "join", join, type, quals, sides, namespace, ...subtrees } as const;
    const item = joins.buildJoinedItem(walk.level, tree);
    const usingAlias = this.getAliasName(join.join_using_alias);
    const merged = item.slots.slice(0, ast.listNames(join.usingClause).length);
    const named = usingAlias === null ? [] : [{ ...item, name: usingAlias, slots: merged }];
    const visible = [...namespace, ...named];
    const hidden = join.alias === undefined ? visible : [];
    const members = hidden.map((member) => ({ ...member, columnsVisible: false }));
    return { item, members, tree };
  }

  private buildRangeVarItem({ walk, rangeVar, place, kind = "select" }: BuildRangeVarItemOptions) {
    const { level } = walk;
    const relname = String(rangeVar?.relname);
    const alias = rangeVar?.alias;
    const name = this.getAliasName(alias) ?? relname;
    const visible = rangeVar?.schemaname === undefined && kind === "select";
    const cte = visible ? level.ctes.find((found) => found.name === relname) : undefined;

    if (cte !== undefined) {
      return this.buildLeaf({ walk, name, alias, entry: { ...cte, relation: null }, place });
    }

    const relation = level.catalog.findRangeRelation(rangeVar);
    const inherited = rangeVar?.inh === true;
    const viewed = relation === null ? null : this.resolveViewOutput({ level, relation, kind });
    const instead = relation?.insteadOf.includes(kind) === true;

    const ruled =
      instead && place.inserted
        ? resolveRuleReturning({ scope: level, relation, inserted: place.inserted })
        : null;

    const isReplaced = instead && ruled === null;
    const output = isReplaced ? null : viewed;

    const columns =
      relation === null
        ? []
        : this.buildStoredColumns({ level, relation, inherited, output, place, ruled });

    const entry = { relation, columns, complete: relation !== null, body: null };
    const nulledBy = isReplaced ? ABSENT_ROW : place.nulledBy;
    return this.buildLeaf({ walk, name, alias, entry, place: { ...place, nulledBy } });
  }

  private resolveViewOutput({ level, relation, kind }: ResolveViewOutputOptions) {
    const output = this.findViewOutput(level, relation);

    if (output?.complete !== true || output.columns.length !== relation.columns.length) {
      return null;
    }

    if (this.isFilteredByView(kind) || relation.cascadedCheckOption) {
      return output;
    }

    const columns = output.columns.map((found) => ({
      ...found,
      source: this.findBaseSource(level, found),
    }));

    return { ...output, columns };
  }

  private isFilteredByView(kind: StatementKind) {
    switch (kind) {
      case "select":
      case "delete":
        return true;
      case "insert":
      case "update":
      case "command":
        return false;
    }
  }

  private findViewOutput(level: ExpressionScope, relation: CatalogRelation): Output | null {
    const built = VIEW_OUTPUTS.get(level.derived) ?? new Map<string, Output | null>();
    const { searchPath, searchPathSetting, user } = level;
    const key = JSON.stringify([relation.oid, searchPath, searchPathSetting, user]);
    VIEW_OUTPUTS.set(level.derived, built);

    if (!built.has(key)) {
      const tree = this.parseDefinition(level, this.findDefinition(level, relation));
      built.set(key, null);
      built.set(key, this.buildDefinedOutput(this.buildStoredBase(level), tree));
    }

    return built.get(key) ?? null;
  }

  private findDefinition({ snapshot, unreadViews }: Base, relation: CatalogRelation) {
    if (relation.kind !== "view" || !SYSTEM_SCHEMAS.includes(relation.schema)) {
      return relation.viewDefinition;
    }

    const definition = snapshot.systemViews.get(relation.oid);

    if (definition === undefined) {
      unreadViews.add(relation.oid);
    }

    return definition ?? null;
  }

  private buildDefinedOutput(base: Base, tree: ParseResult | null): Output | null {
    if (tree?.stmts?.length !== 1) {
      return null;
    }

    return this.buildOutputColumns(this.buildScope(ast.getFirstStatement(tree), base));
  }

  private parseDefinition({ snapshot, parser }: Base, definition: string | null) {
    if (parser === null || definition === null) {
      return null;
    }

    const parsed = PARSED_DEFINITIONS.get(snapshot) ?? new Map<string, ParseResult | null>();
    PARSED_DEFINITIONS.set(snapshot, parsed);

    if (!parsed.has(definition)) {
      const outcome = parser.parse(definition);
      parsed.set(definition, outcome.ok ? outcome.tree : null);
    }

    return parsed.get(definition) ?? null;
  }

  private findBaseSource(level: ExpressionScope, { origin }: RangeColumn): ColumnSource | null {
    const stored = typeof origin === "object" ? level.catalog.findStoredColumn(origin) : null;

    if (stored === null) {
      return null;
    }

    return { kind: "stored", ...stored, inherited: true, write: "none", generation: null };
  }

  private buildStoredColumns({
    level,
    relation,
    inherited,
    output,
    place,
    ruled,
  }: BuildStoredColumnsOptions) {
    return relation.columns.map((stored, index): RangeColumn => {
      const origin: ColumnOrigin = { table: relation.oid, column: stored.number };
      const viewed = ruled?.[index] ?? output?.columns[index]?.source ?? null;
      const write = place.writes?.(stored.name) ?? "none";

      const source = {
        kind: "stored",
        relation,
        column: stored,
        inherited,
        write,
        generation: () => {
          return this.findGenerationProof({ level, relation, name: stored.name, inherited });
        },
      } as const;

      const { name, number } = stored;

      return {
        name,
        attnum: number,
        origin,
        stored,
        source: viewed ?? source,
        fromFunctionBody: false,
        rowField: false,
      };
    });
  }

  private findGenerationProof({
    level,
    relation,
    name,
    inherited,
  }: FindGenerationProofOptions): Nullability | null {
    const column = relation?.columns.find((candidate) => candidate.name === name);

    if (
      relation === undefined ||
      column === undefined ||
      column.generation === null ||
      !GENERATING_KINDS.has(relation.kind)
    ) {
      return null;
    }

    const nullability = this.resolveGenerationNullability({ level, relation, column });

    if (nullability.kind !== "nonnull") {
      return null;
    }

    const inheritors = inherited ? relation.inheritors : [];

    const proven = inheritors.every((oid) => {
      const child = level.snapshot.relations.get(oid);
      return this.findGenerationProof({ level, relation: child, name, inherited: false }) !== null;
    });

    return proven ? nullability : null;
  }

  private resolveGenerationNullability({
    level,
    relation,
    column,
  }: ResolveGenerationNullabilityOptions): Nullability {
    const known = GENERATIONS.get(level.builtins) ?? new Map<string, Nullability>();
    GENERATIONS.set(level.builtins, known);
    const key = `${relation.oid}:${column.number}`;

    if (!known.has(key)) {
      known.set(key, UNPROVEN);
      known.set(key, this.evaluateGeneration({ level, relation, column }));
    }

    return known.get(key) ?? UNPROVEN;
  }

  private evaluateGeneration({ level, relation, column }: ResolveGenerationNullabilityOptions) {
    const tree = this.parseGenerationTree({ level, relation, column });

    if (tree === null || tree === undefined) {
      return UNPROVEN;
    }

    const base = { ...level, parser: null, outer: null, depth: level.depth + 1, ctes: [] };
    const scope = this.buildScope(ast.getFirstStatement(tree), base);
    const [found] = this.buildOutputColumns(scope).columns;
    return scopes.resolveSourceNullability(scope, found?.source ?? null);
  }

  private parseGenerationTree({ level, relation, column }: ResolveGenerationNullabilityOptions) {
    const parsed = PARSED_GENERATIONS.get(level.snapshot) ?? new Map<string, ParseResult | null>();
    PARSED_GENERATIONS.set(level.snapshot, parsed);
    const key = `${relation.oid}:${column.number}`;

    if (!parsed.has(key)) {
      const table = [relation.schema, relation.name].map(quoteIdentifier).join(".");
      const outcome = level.parser?.parse(`SELECT ${column.generation} FROM ONLY ${table}`);
      parsed.set(key, outcome?.ok === true ? outcome.tree : null);
    }

    return parsed.get(key);
  }

  private buildSubselectItem({ walk, subselect, place }: BuildSubselectItemOptions) {
    const { level } = walk;
    const lateral = subselect.lateral === true;
    const outer = lateral ? { ...level, namespace: place.left } : level.outer;
    const base = { ...level, outer, depth: level.depth + 1 };
    const body = this.buildScope(ast.toStatement(subselect.subquery), base);
    walk.bodies.push(body);
    const { alias } = subselect;
    const entry = { relation: null, body, ...this.buildOutputColumns(body) };
    return this.buildLeaf({ walk, name: this.getAliasName(alias), alias, entry, place });
  }

  private buildFunctionItem({ walk, body, place }: BuildFunctionItemOptions) {
    const scope = { ...walk.level, namespace: place.left };

    const calls = (body.functions ?? []).flatMap((fn) => {
      const [first, definitions] = ast.unwrap(fn, "List")?.items ?? [];
      const defined = ast.collectNodes([definitions, ...(body.coldeflist ?? [])], "ColumnDef");
      const nodes = defined.length === 0 ? this.listZippedCalls(first) : [first];
      return nodes.map((node) => ({ node, defined }));
    });

    const { alias } = body;
    const [first] = calls;
    const name = this.getAliasName(alias) ?? getExpressionName(first?.node);
    const columns = this.buildFunctionColumns({ scope, body, calls, name });
    const entry = { relation: null, columns, complete: columns.length > 0, body: null };
    return this.buildLeaf({ walk, name, alias, entry, place });
  }

  private listZippedCalls(node: Node | undefined): readonly (Node | undefined)[] {
    const call = ast.unwrap(node, "FuncCall");
    const args = call?.args ?? [];
    const isUnnest = ast.listNames(call?.funcname).join(".") === "unnest";

    if (call === undefined || !isUnnest || args.length < 2 || call.func_variadic !== undefined) {
      return [node];
    }

    return args.map((arg) => ({ FuncCall: { ...call, args: [arg] } }));
  }

  private buildFunctionColumns({ scope, body, calls, name }: BuildFunctionColumnsOptions) {
    const single = calls.length === 1;

    const nodes = calls.map(({ node }) => node);
    const canPad = ast.collectNodes(nodes, "FuncCall").some((call) => {
      return scope.builtins.canReturnSet(scope, call);
    });

    const outputs = calls.map(({ node, defined }) => {
      return this.resolveProducedColumns({
        scope,
        node,
        name: single ? name : getExpressionName(node),
        defined,
      });
    });

    if (outputs.includes(null)) {
      return [];
    }

    const produced = outputs.flatMap((found) => found ?? []);
    const defines = calls.some(({ defined }) => defined.length > 0);
    const ordinality = body.ordinality === true ? ["ordinality"] : [];
    const keepsRowType = single && ordinality.length === 0;

    const own = produced.map(([each, source, field = null, fromFunctionBody = false], index) => {
      const column = this.buildColumn({
        name: each,
        index,
        origin: "computed",
        source: single || !canPad ? source : this.toPadded(scope, source),
      });

      const rowField = field !== null || defines;
      return { ...column, stored: keepsRowType ? field : null, fromFunctionBody, rowField };
    });

    const numbered = ordinality.map((each) => {
      return this.buildColumn({
        name: each,
        index: own.length,
        origin: "computed",
        source: ORDINALITY,
      });
    });

    return [...own, ...numbered];
  }

  private resolveProducedColumns({
    scope,
    node,
    name,
    defined,
  }: ResolveProducedColumnsOptions): Produced | null {
    const call = ast.unwrap(node, "FuncCall");
    const row = call === undefined ? null : scope.builtins.findCalledFunction(scope, call);

    if (call !== undefined && defined.length > 0) {
      const names = defined.map(({ colname = null }) => colname);
      const body = this.listBodyColumns({ scope, call, row, names });

      return (
        body ??
        defined.map(({ colname = null, typeName }) => [colname, this.toDeclared(scope, typeName)])
      );
    }

    if (node === undefined || call === undefined) {
      const type = scope.builtins.resolveType(scope, node);
      const isValue = node !== undefined && isType(type) && !this.isRowType(scope, type);
      return isValue ? [[name, { kind: "expression", scope, node }]] : null;
    }

    const callee = ast.getBuiltinName(call.funcname);

    if (this.isKeyedRows({ scope, call, row, name: callee })) {
      const [keyType, ...valueTypes] = row?.resultTypes ?? [];
      const [key, ...values] = row?.resultColumns ?? ["key", "value"];

      return [
        [key, { ...NEVER_NULL, typeOid: keyType }],
        ...values.map((each, index) => [each, this.toUnproven(scope, valueTypes[index])] as const),
      ];
    }

    const source = this.resolveFunctionSource(scope, call);

    const isJson = JSON_ELEMENTS.has(callee ?? "");

    if (source?.kind === "elements" && !isJson) {
      const type = scope.builtins.resolveType(scope, source.array);

      const element = isType(type)
        ? scope.catalog.findElementType(scope.catalog.findBaseType(type))
        : null;

      return type === null ? null : (this.listCompositeFields(scope, element) ?? [[name, source]]);
    }

    if (source !== null) {
      return [[isJson ? "value" : name, source]];
    }

    const names = this.listResultNames({ scope, row, name });
    const body = this.listBodyColumns({ scope, call, row, names });

    if (body !== null) {
      return body;
    }

    const type = scope.builtins.resolveType(scope, node);
    const isRow = this.isRowType(scope, type);

    if (!isRow && this.isProvableCall(scope, call)) {
      return [[name, { kind: "expression", scope, node }]];
    }

    if (isRow || (!isType(type) && names.length === 1)) {
      return this.listCompositeFields(scope, isType(type) ? type : null);
    }

    return names.map((each, index) => {
      return [each, this.toUnproven(scope, isType(type) ? type.oid : row?.resultTypes[index])];
    });
  }

  private toUnproven({ snapshot }: ExpressionScope, oid: Oid | undefined) {
    const isPseudo = snapshot.types.get(oid ?? 0)?.kind === "pseudo";
    return { kind: "known", nullability: UNPROVEN, typeOid: isPseudo ? undefined : oid } as const;
  }

  private toPadded(scope: ExpressionScope, source: ColumnSource | null) {
    const type = scope.builtins.resolveSourceType(source);

    return {
      ...this.toUnproven(scope, isType(type) ? type.oid : undefined),
      elements: scope.derived.resolveSourceElements(source),
      depth: scope.derived.resolveSourceDepth(scope, source),
    };
  }

  private isProvableCall(scope: ExpressionScope, call: FuncCall): boolean {
    return (
      typeof callRules.resolvePlainFunctionRule(scope, call) !== "string" ||
      callRules.isNonnullExtensionCall(scope, call) ||
      scope.builtins.findFunctionCast(scope, call) !== null
    );
  }

  private listResultNames({
    scope,
    row,
    name,
  }: ListResultNamesOptions): readonly (string | null)[] {
    if (row === null) {
      return [null];
    }

    const columns = row.resultColumns ?? [];

    if (columns.length > 1) {
      return columns;
    }

    const declared = scope.snapshot.types.get(row.resultType) ?? null;
    const fields = this.listCompositeFields(scope, declared);
    return fields?.map(([field]) => field) ?? [columns[0] ?? name];
  }

  private listBodyColumns({ scope, call, row, names }: ListBodyColumnsOptions): Produced | null {
    if (row === null || row.body === null) {
      return null;
    }

    const { body } = row;
    const sources = this.readFunction({ scope, call, row, body })?.columns;
    const declared = scope.snapshot.types.get(row.resultType) ?? null;
    const fields = this.listCompositeFields(scope, declared);
    const type = scope.builtins.resolveType(scope, { FuncCall: call });
    const isPolymorphic = declared?.kind === "pseudo" && !this.isRowType(scope, declared);

    if (isPolymorphic && (!isType(type) || this.isRowType(scope, type))) {
      return null;
    }

    if (sources?.length !== names.length) {
      return null;
    }

    return sources.map((source, index) => {
      return [names[index] ?? null, source, fields?.[index]?.[2] ?? null, true];
    });
  }

  findReturnedValue(scope: ExpressionScope, call: FuncCall): ColumnSource | null {
    const row = scope.builtins.findCalledFunction(scope, call);

    if (scope.parser === null || row === null || row.body === null || row.returnsSet) {
      return null;
    }

    return this.readFunction({ scope, call, row, body: row.body })?.value ?? null;
  }

  private readFunction(options: ReadFunctionOptions): FunctionRead {
    const { scope, row, body } = options;
    const sources = this.listArgumentSources(options);

    if (sources === null || scope.enclosingFunctions.includes(row.oid)) {
      return null;
    }

    const args = row.returnsSet ? sources : this.listPassedValues(scope, sources);

    if (!row.returnsSet && body.strict && args.some(isNullableValue)) {
      return null;
    }

    const key = row.returnsSet ? this.toReadKey(options) : this.buildReadKey({ scope, row, args });

    if (key === null) {
      return this.buildFunctionRead({ scope, row, body, args });
    }

    const reads = FUNCTION_READS.get(scope.derived) ?? new Map<string, FunctionRead>();
    FUNCTION_READS.set(scope.derived, reads);

    if (!reads.has(key)) {
      reads.set(key, this.buildFunctionRead({ scope, row, body, args }));
    }

    return reads.get(key) ?? null;
  }

  private listPassedValues(scope: ExpressionScope, sources: readonly ColumnSource[]) {
    return sources.map((source): ColumnSource => {
      const nullability = scopes.resolveSourceNullability(scope, source);
      const type = scope.builtins.resolveSourceType(source);
      const typeOid = isType(type) ? type.oid : undefined;
      return { kind: "known", nullability: PASSED[nullability.kind], typeOid };
    });
  }

  private toReadKey({ scope, call, row }: ReadFunctionOptions): string | null {
    const columns = ast.collectNodes(call.args, "ColumnRef").map((columnRef) => {
      return [columnRef, this.toReferenceKey(scope, columnRef)] as const;
    });

    const params = ast.collectNodes(call.args, "ParamRef").map((param) => {
      return [
        param,
        this.toReferenceKey(scope, scopes.toArgumentRef(Number(param.number))),
      ] as const;
    });

    const references = new Map<object, string | null>([...columns, ...params]);
    const traced = columns.every(([, key]) => key !== null);

    if (!traced || ast.hasNode(call.args, "SubLink")) {
      return null;
    }

    const args = JSON.stringify([call.args, call.func_variadic], (field, value: unknown) => {
      const reference = typeof value === "object" && value !== null ? references.get(value) : null;
      return reference ?? (UNCOMPARED.test(field) ? undefined : value);
    });

    return this.buildReadKey({ scope, row, args: [scope.enclosingFunctions, args] });
  }

  private buildReadKey({ scope, row, args }: BuildReadKeyOptions): string {
    const { searchPath, searchPathSetting, user, catalog } = scope;
    const path = [searchPath, searchPathSetting, user, catalog.snapshot.searchPath];
    return JSON.stringify([row.oid, path, args]);
  }

  private toReferenceKey(scope: ExpressionScope, columnRef: ColumnRef): string | null {
    const located = scopes.findLocated(scope, columnRef);
    const slot = located?.slot ?? null;
    const traced = slot === "row" ? located?.item?.entry : slot?.target?.column;
    const reference = scopes.resolveReference(scope, columnRef);

    if (traced === undefined || traced === null || reference.kind === "unresolved") {
      return null;
    }

    return JSON.stringify([OBJECT_NUMBERS.find(traced), reference.nullability]);
  }

  private buildFunctionRead({ scope, row, body, args }: BuildFunctionReadOptions): FunctionRead {
    const tree = this.parseDefinition(scope, body.sql);

    if (tree === null) {
      return null;
    }

    const ambiguous = body.atomic && ast.listRangeNames(tree).includes(row.name);
    return ambiguous ? null : this.buildFunctionResult({ scope, row, body, tree, args });
  }

  private buildRunScope(scope: ExpressionScope, body: FunctionBody): ExpressionScope {
    const user = body.definer ?? scope.user;
    const searchPathSetting = body.searchPath ?? scope.searchPathSetting;
    const inherits = body.searchPath === null && user === scope.user;
    const hidden = scope.snapshot.hiddenSchemas.get(user) ?? [];

    const searchPath = inherits
      ? scope.searchPath
      : searchPathSetting
          .map((name) => (name === "$user" ? user : name))
          .filter((name) => !hidden.includes(name));

    const readPath = body.atomic ? scope.snapshot.searchPath : searchPath;
    const catalog = scope.catalog.toSearchPath(readPath);
    const builtins = new CatalogBuiltinResolver({ catalog, params: [] });
    const run = { ...scope, catalog, builtins, searchPath, searchPathSetting, user };
    return { ...run, params: [], outer: null, ctes: [] };
  }

  private buildFunctionResult({ scope, row, body, tree, args }: BuildFunctionResultOptions) {
    const base = this.buildRunScope(scope, body);
    const { builtins } = base;
    const enclosingFunctions = [...scope.enclosingFunctions, row.oid];
    const inner = { ...base, enclosingFunctions, depth: base.depth + 1 };
    const outer = this.buildArgumentScope({ base: inner, row, body, args });
    const last = this.buildLastStatement(outer, tree);
    const canSkipRow = last === null || !(row.returnsSet || aggregates.hasExactlyOneRow(last));
    const output = canSkipRow ? null : this.buildOutputColumns(last);

    if (output?.complete !== true) {
      return null;
    }

    const columns = output.columns.map((column) => column.source);
    const declaredResult = scope.snapshot.types.get(row.resultType) ?? null;
    const sources = this.listWholeRowFields({ scope: base, row, columns }) ?? columns;
    const results = this.buildNumberedScope({ base, name: row.name, names: [], sources });

    const converted = sources.map((source, index): ColumnSource | null => {
      const declared = row.resultTypes[index] ?? 0;
      const type = builtins.resolveSourceType(source);

      if (isType(type) && type.oid === declared) {
        return source;
      }

      const column = { ColumnRef: scopes.toArgumentRef(index + 1) };
      const node = this.toTypeCast({ scope: results, node: column, oid: declared });
      return { kind: "expression", scope: results, node };
    });

    const [value = null] = this.isRowType(base, declaredResult) ? columns : converted;
    return { columns: converted, value: columns.length > 1 ? RETURNED_ROW : value };
  }

  private buildLastStatement(outer: ExpressionScope, tree: ParseResult): ExpressionScope | null {
    const statements = (tree.stmts ?? []).map(({ stmt }) => ast.toStatement(stmt));
    const last = statements.at(-1);
    const hasCommand = statements.some(([kind]) => kind === "command");
    const earlier = ast.collectNodes(tree.stmts?.slice(0, -1), "FuncCall");

    const setsConfig = ast.collectNodes(tree, "FuncCall").some((call) => {
      return ast.getCalleeName(call) === "set_config";
    });

    const callsUserFunction = earlier.some((call) => {
      return outer.builtins.findCalledFunction(outer, call)?.schema !== "pg_catalog";
    });

    const canChangePath = hasCommand || setsConfig || callsUserFunction;
    const base = { ...outer, outer, depth: outer.depth + 1 };
    return last === undefined || canChangePath ? null : this.buildScope(last, base);
  }

  private listWholeRowFields({ scope, row, columns }: ListWholeRowFieldsOptions) {
    const [only, ...rest] = columns;
    const declared = scope.snapshot.types.get(row.resultType) ?? null;
    const type = scope.builtins.resolveSourceType(only ?? null);
    const node = only?.kind === "expression" ? only.node : undefined;

    const value = this.isRowType(scope, type) ? (ast.unwrap(node, "TypeCast")?.arg ?? node) : node;
    const built = ast.unwrap(value, "RowExpr");
    const isRowValue = built !== undefined || this.isRowType(scope, type);
    const isOnlyColumn = only !== undefined && only !== null && rest.length === 0;

    if (!isOnlyColumn || !this.isRowType(scope, declared) || !isRowValue) {
      return null;
    }

    const fields = built?.args ?? [];

    if (only.kind !== "expression" || fields.length !== row.resultTypes.length) {
      return row.resultTypes.map(() => null);
    }

    return fields.map((field): ColumnSource => {
      return { kind: "expression", scope: only.scope, node: field };
    });
  }

  private isRowType({ catalog }: Base, type: ArgType): boolean {
    const base = isType(type) ? catalog.findBaseType(type) : null;
    return base?.kind === "composite" || base?.name === "record";
  }

  private buildStoredBase(level: ExpressionScope): Base {
    const catalog = level.catalog.toSearchPath(level.snapshot.searchPath);

    const builtins =
      catalog === level.catalog
        ? level.builtins
        : new CatalogBuiltinResolver({ catalog, params: [] });

    return { ...level, catalog, builtins, outer: null, depth: level.depth + 1, ctes: [] };
  }

  private listArgumentSources({ scope, call, row, body }: ReadFunctionOptions) {
    const args = call.args ?? [];
    const named = args.flatMap((arg) => ast.unwrap(arg, "NamedArgExpr") ?? []);
    const positional = args.filter((arg) => ast.unwrap(arg, "NamedArgExpr") === undefined);
    const last = row.argTypes.length - 1;
    const spread = row.variadicType !== 0 && call.func_variadic !== true;
    const defaults = this.listDefaultSources(scope, body);
    const firstDefault = row.argTypes.length - defaults.length;

    const isConverted = row.argTypes.some((oid) => {
      return scope.snapshot.types.get(oid)?.name.startsWith("anycompatible");
    });

    if (isConverted) {
      return null;
    }

    const bound = row.argTypes.map((oid, index): ColumnSource | null => {
      const name = body.argNames[index];
      const rest = spread && index === last ? positional.slice(index) : [];
      const array = rest.length > 0 ? { A_ArrayExpr: { elements: rest } } : undefined;
      const node = array ?? positional[index] ?? named.find((arg) => arg.name === name)?.arg;

      if (node !== undefined) {
        return { kind: "expression", scope, node: this.toTypeCast({ scope, node, oid }) };
      }

      return defaults[index - firstDefault] ?? null;
    });

    return bound.every((source) => source !== null) ? bound : null;
  }

  private toTypeCast({ scope, node, oid }: ToTypeCastOptions): Node {
    const type = scope.snapshot.types.get(oid);

    if (type === undefined || type.kind === "pseudo") {
      return node;
    }

    const typeName = { names: ast.buildNames([type.schema, type.name]) };
    return { TypeCast: { arg: node, typeName } };
  }

  private listDefaultSources(scope: ExpressionScope, { argDefaults }: FunctionBody) {
    const tree = this.parseDefinition(scope, argDefaults === null ? null : `SELECT ${argDefaults}`);
    const output = this.buildDefinedOutput(this.buildStoredBase(scope), tree);
    return output?.columns.map((column) => column.source) ?? [];
  }

  private buildArgumentScope({ base, row, body, args }: BuildArgumentScopeOptions) {
    const names = body.argNames;
    const scope = this.buildNumberedScope({ base, name: row.name, names, sources: args });

    if (!body.strict) {
      return scope;
    }

    const keys = args.flatMap((_, index) => {
      return scopes.toExpressionKey(scope, { ColumnRef: scopes.toArgumentRef(index + 1) }) ?? [];
    });

    return scopes.addNarrowedKeys({ scope, keys, by: "strict-call" });
  }

  private buildNumberedScope({ base, name, names, sources }: BuildNumberedScopeOptions) {
    const empty = this.buildScope(ast.toStatement({ SelectStmt: {} }), base);

    const columns = sources.map((source, index) => {
      return this.buildColumn({ name: names[index] ?? "", index, origin: "computed", source });
    });

    const entry = {
      id: `${empty.depth}:${ARGUMENTS}`,
      name,
      relation: null,
      columns,
      complete: true,
      nulledBy: [],
      body: null,
    };

    const listSlots = (naming: (index: number) => string) => {
      return columns.map((column, index) => ({ name: naming(index), target: { entry, column } }));
    };

    const named = { name, entry, slots: listSlots((index) => names[index] ?? ""), complete: true };
    const numbered = { ...named, name: ARGUMENTS, slots: listSlots((index) => `$${index + 1}`) };
    const items = [named, numbered].map((item) => ({ ...item, columnsVisible: item === named }));
    return { ...empty, namespace: items };
  }

  private listCompositeFields(scope: ExpressionScope, type: CatalogType | null) {
    const { relation = 0 } = type === null ? {} : scope.catalog.findBaseType(type);

    const fields = scope.snapshot.relations.get(relation)?.columns.map((field) => {
      return [field.name, this.toUnproven(scope, field.typeOid), field] as const;
    });

    return fields ?? null;
  }

  private isKeyedRows({ scope, call, row, name }: IsKeyedRowsOptions) {
    if (name === "each") {
      return scope.builtins.findOnlyExtension(ast.listNames(call.funcname)) === "hstore";
    }

    const unnestsTsvector = name === "unnest" && (row?.resultTypes.length ?? 0) > 1;
    return (KEYED.has(name ?? "") || unnestsTsvector) && scope.builtins.isBuiltinCall(scope, call);
  }

  private buildTableFunctionItem({ walk, body, place }: BuildTableFunctionItemOptions) {
    const { alias } = body;

    const produced = this.listTableFunctionColumns(walk.level, body);

    const columns = produced.map(([name, source], index) => {
      return { ...this.buildColumn({ name, index, origin: "computed", source }), rowField: true };
    });

    const entry = { relation: null, columns, complete: true, body: null };
    return this.buildLeaf({ walk, name: this.getAliasName(alias), alias, entry, place });
  }

  private listTableFunctionColumns(scope: ExpressionScope, body: TableFunction): Produced {
    return (body.columns ?? []).flatMap((node): Produced => {
      const [key, definition] = ast.getEntry(node);

      switch (key) {
        case "RangeTableFuncCol": {
          const name = String(definition.colname);
          const declared = this.toDeclared(scope, definition.typeName);

          if (definition.for_ordinality === true) {
            return [[name, ROW_NUMBER]];
          }

          const source = definition.is_not_null ? { ...declared, ...NEVER_NULL } : declared;
          return [[name, source]];
        }
        case "JsonTableColumn":
          return this.listJsonTableColumns(scope, definition);
        default:
          return [];
      }
    });
  }

  private listJsonTableColumns(scope: ExpressionScope, definition: JsonTableColumn): Produced {
    const name = String(definition.name);
    const declared = this.toDeclared(scope, definition.typeName);

    switch (definition.coltype) {
      case "JTC_NESTED":
        return this.listTableFunctionColumns(scope, definition).map(([nested, source]) => {
          return [nested, this.toPadded(scope, source)];
        });
      case "JTC_FOR_ORDINALITY":
        return [[name, ROW_NUMBER]];
      case "JTC_EXISTS": {
        const canFail = definition.on_error?.btype === "JSON_BEHAVIOR_UNKNOWN";
        return [[name, canFail ? declared : { ...declared, ...NEVER_NULL }]];
      }
      default:
        return [[name, declared]];
    }
  }

  private toDeclared(scope: ExpressionScope, typeName: TypeName | undefined) {
    return this.toUnproven(scope, scope.catalog.findCastType(typeName)?.oid);
  }

  private buildLeaf({ walk, name, alias, entry, place }: BuildLeafOptions): NamespaceItem {
    const columns = this.applyColumnNames({
      columns: entry.columns,
      complete: entry.complete,
      names: ast.listNames(alias?.colnames),
    });

    const id = `${walk.level.depth}:${walk.next++}`;
    const added: RangeEntry = { ...entry, name: name ?? "", columns, id, nulledBy: place.nulledBy };

    const slots = columns.map((found) => ({
      name: found.name,
      target: { entry: added, column: found },
    }));

    return { name, entry: added, slots, complete: entry.complete, columnsVisible: true };
  }

  private applyColumnNames({ columns, complete, names }: ApplyColumnNamesOptions): RangeColumn[] {
    const width = complete ? columns.length : Math.max(columns.length, names.length);

    return Array.from({ length: width }, (_, index) => {
      const found =
        columns[index] ?? this.buildColumn({ name: null, index, origin: null, source: null });

      return { ...found, name: names[index] ?? found.name };
    });
  }

  private buildColumn({ name, index, origin, source }: BuildColumnOptions) {
    return {
      name,
      attnum: index + 1,
      origin,
      stored: null,
      source,
      fromFunctionBody: false,
      rowField: false,
    };
  }

  private getAliasName(alias: Alias | undefined): string | null {
    const name = alias?.aliasname;
    return typeof name === "string" ? name : null;
  }
}

export const scopeBuilder = new ExpressionScopeBuilder();

const TOP: Place = { nulledBy: [], left: [] };
const ABSENT_ROW: readonly Nulling[] = [{ join: "returning", type: "JOIN_LEFT", side: "right" }];
const PARSED_DEFINITIONS = new WeakMap<CatalogSnapshot, Map<string, ParseResult | null>>();
const VIEW_OUTPUTS = new WeakMap<DerivedNullability, Map<string, Output | null>>();
const PARSED_GENERATIONS = new WeakMap<CatalogSnapshot, Map<string, ParseResult | null>>();
const GENERATIONS = new WeakMap<CatalogBuiltinResolver, Map<string, Nullability>>();
const GENERATING_KINDS = new Set<CatalogRelation["kind"]>(["table", "partitioned"]);

const NEVER_NULL = {
  kind: "known",
  nullability: buildNonnull("table-function-column-never-null"),
} as const;

const ORDINALITY = { ...NEVER_NULL, typeOid: 20 } as const;
const ROW_NUMBER = { ...NEVER_NULL, typeOid: 23 } as const;
const JSON_ELEMENTS = new Set(["json_array_elements", "jsonb_array_elements"]);
const KEYED = new Set(["json_each", "jsonb_each", "json_each_text", "jsonb_each_text"]);
const MODIFIES_RELATION = new Set<StatementKind>(["update", "delete", "insert"]);

type FiguredName = readonly [string, number] | null;

const NAME_STRENGTH: Readonly<Record<string, FiguredName>> = {
  A_Const: ["?column?", 0],
  ParamRef: ["?column?", 0],
  BoolExpr: ["?column?", 0],
  NullTest: ["?column?", 0],
  BooleanTest: ["?column?", 0],
  A_ArrayExpr: ["array", 1],
  RowExpr: ["row", 1],
  CoalesceExpr: ["coalesce", 2],
  GroupingFunc: ["grouping", 2],
};

const SUBLINK_NAMES: Readonly<Record<string, FiguredName>> = {
  EXISTS_SUBLINK: ["exists", 2],
  ARRAY_SUBLINK: ["array", 2],
};

export function resolveTargetName(target: ResTarget | undefined): FiguredName {
  const name = target?.name;
  return typeof name === "string" ? [name, 2] : resolveExpressionName(target?.val);
}

function getExpressionName(node: Node | undefined): string | null {
  const [name = null] = resolveExpressionName(node) ?? [];
  return name;
}

function resolveExpressionName(node: Node | undefined): FiguredName {
  const [key, body] = ast.getEntry(node);

  switch (key) {
    case "ColumnRef":
      return resolveLastName(body.fields);
    case "FuncCall":
      return resolveLastName(body.funcname);
    case "CollateClause":
      return resolveExpressionName(body.arg);
    case "A_Expr":
      return body.kind === "AEXPR_NULLIF" ? ["nullif", 2] : ["?column?", 0];
    case "MinMaxExpr":
      return [body.op === "IS_GREATEST" ? "greatest" : "least", 2];
    case "TypeCast":
      return resolveCastName(body);
    case "CaseExpr":
      return resolveCaseName(body);
    case "SubLink":
      return resolveSublinkName(body);
    case "SQLValueFunction":
      return body.op === undefined ? null : [body.op.replace(/^SVFOP_|_N$/g, "").toLowerCase(), 2];
    case undefined:
      return null;
    default:
      return NAME_STRENGTH[key] ?? null;
  }
}

function resolveLastName(names: readonly Node[] | undefined): FiguredName {
  const last = ast.listNames(names).at(-1);
  return last === undefined ? null : [last, 2];
}

function resolveCastName(body: TypeCast): FiguredName {
  const inner = resolveExpressionName(body.arg);
  const type = ast.getCastTarget(body.typeName);
  return pickStrongName(inner, type === null ? null : [type, 1]);
}

function resolveCaseName(body: CaseExpr): FiguredName {
  const otherwise = resolveExpressionName(body.defresult ?? { A_Const: {} });
  return pickStrongName(otherwise, ["case", 1]);
}

function pickStrongName(name: FiguredName, fallback: FiguredName): FiguredName {
  if (name === null) {
    return null;
  }

  const [, strength] = name;
  return strength > 1 ? name : fallback;
}

function resolveSublinkName(body: SubLink): FiguredName {
  const type = String(body.subLinkType);
  const select = ast.unwrap(body.subselect, "SelectStmt");
  const [target] = select?.targetList ?? [];

  if (type !== "EXPR_SUBLINK") {
    return SUBLINK_NAMES[type] ?? null;
  }

  return ast.isSetOperation(select) ? null : resolveTargetName(ast.unwrap(target, "ResTarget"));
}

function isNullableValue(source: ColumnSource): boolean {
  return source.kind === "known" && source.nullability.kind === "nullable";
}

class ObjectNumbers {
  private readonly numbers = new WeakMap<object, number>();
  private count = 0;

  find(value: object): number {
    const known = this.numbers.get(value) ?? ++this.count;
    this.numbers.set(value, known);
    return known;
  }
}

const PASSED = {
  nonnull: buildNonnull("sql-function-argument-never-null"),
  assumed: { kind: "assumed", policy: "array-elements" },
  nullable: UNPROVEN,
} as const satisfies Record<Nullability["kind"], Nullability>;

const RETURNED_ROW = {
  kind: "known",
  nullability: buildNonnull("sql-function-row-never-null"),
} as const;

const FUNCTION_READS = new WeakMap<DerivedNullability, Map<string, FunctionRead>>();
const OBJECT_NUMBERS = new ObjectNumbers();
