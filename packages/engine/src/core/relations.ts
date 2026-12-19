import type {
  Alias,
  CaseExpr,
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
  WithClause,
} from "@pgsql/types";
import {
  type CatalogRelation,
  type CatalogRelationColumn,
  type CatalogSnapshot,
  type CatalogSnapshotAccessor,
  type CatalogType,
} from "./catalog";
import { type JoinTree, type Nulling, joins } from "./joins";
import {
  type ColumnSource,
  type DerivedNullability,
  type ExpressionScope,
  type Origin,
  isType,
  scopes,
} from "./scope";
import { ast, type Query, type Statement } from "./ast";
import { callRules, isArrayValued } from "./calls";
import { SINGLE_ROW, aggregates } from "./aggregates";
import { SET_RETURNING, type Nullability, UNPROVEN, buildNonnull } from "./rules";
import { type InsertedLookup, createInsertedLookup, resolveRuleReturning } from "./rule-returning";
import { type Writes, buildStatementWrites } from "./writes";
import type { CatalogBuiltinResolver } from "./builtins";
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
  readonly outer: ExpressionScope | null;
  readonly depth: number;
  readonly ctes: readonly WithQuery[];
  readonly aggregateInputOf?: Query | null;
  readonly countedGroup?: Query | null;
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

interface ApplyNullRejectionsOptions {
  readonly scope: ExpressionScope;
  readonly trees: readonly JoinTree[];
  readonly kind: StatementKind;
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

interface BuildFunctionColumnsOptions {
  readonly scope: ExpressionScope;
  readonly body: RangeFunction;
  readonly calls: readonly (FuncCall | undefined)[];
  readonly name: string | null;
}

interface ResolveProducedColumnsOptions {
  readonly scope: ExpressionScope;
  readonly call: FuncCall | undefined;
  readonly name: string | null;
}

type Produced = readonly (readonly [
  name: string | null,
  source: ColumnSource | null,
  field?: CatalogRelationColumn,
])[];

interface IsKeyedRowsOptions {
  readonly scope: ExpressionScope;
  readonly call: FuncCall;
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

    if (name !== "unnest") {
      return ROWS.has(name) ? NEVER_NULL : null;
    }

    return args.length === 1 ? { kind: "elements", scope, array } : null;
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
      aggregateInputOf: base.aggregateInputOf ?? null,
      countedGroup: base.countedGroup ?? null,
    };

    const walk: Walk = { level: { ...level, ...empty }, bodies: [...own.bodies], next: 0 };
    const inner = { ...base, ctes: own.ctes, depth: base.depth + 1 };
    const { namespace, trees } = this.buildNamespace({ walk, statement: [kind, body], inner });
    const arms = kind === "select" && ast.isSetOperation(body) ? [body.larg, body.rarg] : [];

    for (const arm of arms) {
      walk.bodies.push(this.buildScope(["select", arm ?? {}], inner));
    }

    const built = { ...level, namespace, bodies: walk.bodies, ...empty };
    const setReturningCalls = aggregates.listRowSources(built, body.targetList);
    return this.applyNullRejections({ scope: { ...built, setReturningCalls }, trees, kind });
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
    const returning = modifies ? this.buildReturningRows({ walk, kind, body, taken }) : [];
    return { namespace: [...taken, ...returning], trees };
  }

  private createSourceLookup({ walk, statement: [kind, body], inner }: WalkedStatement) {
    const source = body.selectStmt;

    const sourceBody =
      source === undefined ? undefined : this.buildScope(ast.toStatement(source), inner);

    if (sourceBody !== undefined) {
      walk.bodies.push(sourceBody);
    }

    const getSourceOutput = () => {
      return sourceBody === undefined ? undefined : this.buildOutputColumns(sourceBody);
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

  private applyNullRejections({ scope, trees, kind }: ApplyNullRejectionsOptions) {
    const listKeysRejectedBy = (
      condition: Node | undefined,
      namespace: readonly NamespaceItem[],
    ) => {
      return callRules.listNullRejected({ ...scope, namespace }, condition);
    };

    const where = callRules.listNullRejected(scope, scope.query.whereClause);
    const joinTypes = joins.tightenJoinTypes({ trees, where, rejectedBy: listKeysRejectedBy });

    const reduced = {
      ...scope,
      joinTypes: joins.resolveSelfMatchedJoinTypes({ ...scope, joinTypes }, trees),
    };

    if (kind !== "select") {
      return reduced;
    }

    const joined = joins.collectInnerJoinRejected({
      trees,
      joinTypes: reduced.joinTypes,
      rejectedBy: listKeysRejectedBy,
    });

    return scopes.addNarrowedKeys({
      scope: scopes.addNarrowedKeys({ scope: reduced, keys: joined, by: "join-on" }),
      keys: where,
      by: "where",
    });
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

    const columns = recursive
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

  private buildReturningRows({ walk, kind, body, taken }: BuildReturningRowsOptions) {
    const actions = ast
      .collectNodes(body.mergeWhenClauses, "MergeWhenClause")
      .flatMap((clause) => clause.commandType ?? []);

    const commands = actions.length > 0 ? actions : [`CMD_${kind.toUpperCase()}`];
    const options = ast.collectNodes(body.returningClause, "ReturningOption");
    const newWrites = buildStatementWrites({ catalog: walk.level.catalog, kind, body });

    return (["OLD", "NEW"] as const).flatMap((row) => {
      const option = options.find((found) => found.option === `RETURNING_OPTION_${row}`);
      const name = option === undefined ? row.toLowerCase() : String(option.value);

      if (option === undefined && taken.some((item) => item.name === name)) {
        return [];
      }

      const absent = commands.includes(row === "OLD" ? "CMD_INSERT" : "CMD_DELETE");

      const writes = row === "NEW" ? newWrites : undefined;
      const place = { ...TOP, nulledBy: absent ? ABSENT_ROW : [], writes };

      const item = this.buildRangeVarItem({ walk, rangeVar: body.relation, place, kind });

      return [{ ...item, name, columnsVisible: false }];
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

    const columns =
      relation === null
        ? []
        : this.buildStoredColumns({ level, relation, inherited, output: viewed, place, ruled });

    const entry = { relation, columns, complete: relation !== null, body: null };
    const nulledBy = instead && ruled === null ? ABSENT_ROW : place.nulledBy;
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
    const built = VIEW_OUTPUTS.get(level.derived) ?? new Map<CatalogRelation, Output | null>();
    VIEW_OUTPUTS.set(level.derived, built);

    if (!built.has(relation)) {
      built.set(relation, null);
      built.set(relation, this.buildViewOutput(level, relation));
    }

    return built.get(relation) ?? null;
  }

  private buildViewOutput(level: ExpressionScope, relation: CatalogRelation): Output | null {
    const tree = this.parseViewTree(level, relation);

    if (tree === null || tree === undefined) {
      return null;
    }

    const base = { ...level, outer: null, depth: level.depth + 1, ctes: [] };
    return this.buildOutputColumns(this.buildScope(ast.getFirstStatement(tree), base));
  }

  private parseViewTree(level: ExpressionScope, relation: CatalogRelation) {
    const { parser } = level;

    if (parser === null) {
      return null;
    }

    const parsed = PARSED_VIEWS.get(level.snapshot) ?? new Map<Oid, ParseResult | null>();
    PARSED_VIEWS.set(level.snapshot, parsed);

    if (!parsed.has(relation.oid)) {
      const definition = relation.viewDefinition;
      const outcome = definition === null ? null : parser.parse(definition);
      parsed.set(relation.oid, outcome?.ok === true ? outcome.tree : null);
    }

    return parsed.get(relation.oid);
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

      return { name: stored.name, attnum: stored.number, origin, stored, source: viewed ?? source };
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

    const base = { ...level, outer: null, depth: level.depth + 1, ctes: [] };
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
      const [first, defined] = ast.unwrap(fn, "List")?.items ?? [];
      const call = ast.unwrap(first, "FuncCall");
      return ast.unwrap(defined, "List") === undefined ? this.listZippedCalls(call) : [call];
    });

    const single = calls.length === 1;
    const { alias } = body;
    const [call] = calls;
    const name = this.getAliasName(alias) ?? (single ? (ast.getCalleeName(call) ?? null) : null);
    const columns = this.buildFunctionColumns({ scope, body, calls, name });
    const entry = { relation: null, columns, complete: columns.length > 0, body: null };
    return this.buildLeaf({ walk, name, alias, entry, place });
  }

  private listZippedCalls(call: FuncCall | undefined): readonly (FuncCall | undefined)[] {
    const args = call?.args ?? [];
    const isUnnest = ast.listNames(call?.funcname).join(".") === "unnest";

    if (call === undefined || !isUnnest || args.length < 2 || call.func_variadic !== undefined) {
      return [call];
    }

    return args.map((arg) => ({ ...call, args: [arg] }));
  }

  private buildFunctionColumns({ scope, body, calls, name }: BuildFunctionColumnsOptions) {
    const defined = ast
      .collectNodes(body.coldeflist, "ColumnDef")
      .flatMap((definition) => definition.colname ?? []);

    const listed = defined.map((each, index) => {
      return this.buildColumn({ name: each, index, origin: "computed", source: null });
    });

    const outputs = calls.map((call) => {
      return this.resolveProducedColumns({ scope, call, name: calls.length === 1 ? name : null });
    });

    const known = defined.length === 0 && outputs.every((found) => found !== null);
    const sources = known ? outputs.flatMap((found) => found ?? []) : [];

    const ordinality = body.ordinality === true ? ["ordinality"] : [];
    const keepsRowType = calls.length === 1 && ordinality.length === 0;

    const own = sources.map(([each, source, field = null], index) => {
      const column = this.buildColumn({
        name: each,
        index,
        origin: "computed",
        source: calls.length === 1 ? source : null,
      });

      return { ...column, stored: keepsRowType ? field : null };
    });

    const numbered = ordinality.map((each) => {
      return this.buildColumn({
        name: each,
        index: own.length,
        origin: "computed",
        source: ORDINALITY,
      });
    });

    return known ? [...own, ...numbered] : listed;
  }

  private resolveProducedColumns({
    scope,
    call,
    name,
  }: ResolveProducedColumnsOptions): Produced | null {
    if (call === undefined) {
      return null;
    }

    const callee = ast.getBuiltinName(call.funcname);

    if (this.isKeyedRows({ scope, call, name: callee })) {
      return [
        ["key", NEVER_NULL],
        ["value", null],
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

    const scalar =
      SINGLE_ROW.has(callee) && typeof callRules.resolvePlainFunctionRule(scope, call) !== "string";

    if (scalar || isArrayValued(scope, { FuncCall: call })) {
      return [[name, { kind: "expression", scope, node: { FuncCall: call } }]];
    }

    const result = scope.builtins.resolveType(scope, { FuncCall: call });
    return this.listCompositeFields(scope, isType(result) ? result : null);
  }

  private listCompositeFields({ catalog, snapshot }: ExpressionScope, type: CatalogType | null) {
    const { relation = 0 } = type === null ? {} : catalog.findBaseType(type);
    const columns = snapshot.relations.get(relation)?.columns;
    return columns?.map((field) => [field.name, null, field] as const) ?? null;
  }

  private isKeyedRows({ scope, call, name }: IsKeyedRowsOptions) {
    if (name === "each") {
      return scope.builtins.findOnlyExtension(ast.listNames(call.funcname)) === "hstore";
    }

    return KEYED.has(name ?? "") && scope.builtins.isBuiltinCall(scope, call);
  }

  private buildTableFunctionItem({ walk, body, place }: BuildTableFunctionItemOptions) {
    const { alias } = body;

    const columns = this.listTableFunctionColumns(body).map(([name, source], index) => {
      return this.buildColumn({ name, index, origin: "computed", source });
    });

    const entry = { relation: null, columns, complete: true, body: null };
    return this.buildLeaf({ walk, name: this.getAliasName(alias), alias, entry, place });
  }

  private listTableFunctionColumns(body: TableFunction): Produced {
    return (body.columns ?? []).flatMap((node): Produced => {
      const [key, definition] = ast.getEntry(node);

      switch (key) {
        case "RangeTableFuncCol": {
          const never = definition.for_ordinality === true || definition.is_not_null === true;
          return [[String(definition.colname), never ? NEVER_NULL : null]];
        }
        case "JsonTableColumn":
          return this.listJsonTableColumns(definition);
        default:
          return [];
      }
    });
  }

  private listJsonTableColumns(definition: JsonTableColumn): Produced {
    const type = definition.coltype;

    if (type === "JTC_NESTED") {
      return this.listTableFunctionColumns(definition).map(([name]) => [name, null]);
    }

    const failure = definition.on_error?.btype;
    const exists = type === "JTC_EXISTS" && failure !== "JSON_BEHAVIOR_UNKNOWN";
    const never = exists || type === "JTC_FOR_ORDINALITY";
    return [[String(definition.name), never ? NEVER_NULL : null]];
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
    return { name, attnum: index + 1, origin, stored: null, source };
  }

  private getAliasName(alias: Alias | undefined): string | null {
    const name = alias?.aliasname;
    return typeof name === "string" ? name : null;
  }
}

export const scopeBuilder = new ExpressionScopeBuilder();

const TOP: Place = { nulledBy: [], left: [] };
const ABSENT_ROW: readonly Nulling[] = [{ join: "returning", type: "JOIN_LEFT", side: "right" }];
const PARSED_VIEWS = new WeakMap<CatalogSnapshot, Map<Oid, ParseResult | null>>();
const VIEW_OUTPUTS = new WeakMap<DerivedNullability, Map<CatalogRelation, Output | null>>();
const PARSED_GENERATIONS = new WeakMap<CatalogSnapshot, Map<string, ParseResult | null>>();
const GENERATIONS = new WeakMap<CatalogBuiltinResolver, Map<string, Nullability>>();
const GENERATING_KINDS = new Set<CatalogRelation["kind"]>(["table", "partitioned"]);

const NEVER_NULL = {
  kind: "known",
  nullability: buildNonnull("table-function-column-never-null"),
} as const;

const ORDINALITY = { ...NEVER_NULL, typeOid: 20 } as const;
const JSON_ELEMENTS = new Set(["json_array_elements", "jsonb_array_elements"]);
const KEYED = new Set(["json_each", "jsonb_each", "json_each_text", "jsonb_each_text"]);
const ROWS = new Set(["json_object_keys", "jsonb_object_keys", "regexp_split_to_table"]);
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
