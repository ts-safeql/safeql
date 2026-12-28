import type { A_Expr, ColumnRef, FuncCall, Node } from "@pgsql/types";
import { UNCOMPARED, ast, type Query } from "./ast";
import {
  type CatalogRelation,
  type CatalogRelationColumn,
  type CatalogSnapshot,
  type CatalogSnapshotAccessor,
  type CatalogType,
  isArrayType,
} from "./catalog";
import { type JoinTypes, joins } from "./joins";
import { resolveTargetName } from "./relations";
import { aggregates } from "./aggregates";
import type { CatalogBuiltinResolver } from "./builtins";
import type { Oid, ParameterTypeFacts, StatementKind } from "./types";
import type { ColumnOrigin } from "../render/render";
import type { Parser } from "./engine";
import {
  type Nullability,
  UNPROVEN,
  buildNarrowed,
  type RejectedKey,
  type NarrowedBy,
  listBuiltins,
  buildNonnull,
  buildNullable,
  removeBuiltins,
  aggregateRules,
} from "./rules";
import type { DerivedSource } from "./derived";
import type {
  RangeColumn,
  RangeEntry,
  Slot,
  SlotTarget,
  NamespaceItem,
  WithQuery,
} from "./relations";
import type { ColumnWrite } from "./writes";

export type Origin = ColumnOrigin | "computed" | null;

export interface DerivedNullability {
  resolve(source: DerivedSource): Nullability;
  resolveSourceElements(source: ColumnSource | null): Nullability;
  resolveSourceDepth(scope: ExpressionScope, source: ColumnSource | null): number | null;
  listKeyReadInputs(scope: ExpressionScope, expression: A_Expr): readonly Nullability[] | null;
}

export interface ExpressionScope {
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
  readonly kind: StatementKind;
  readonly query: Query;
  readonly setReturningCalls: readonly FuncCall[];
  readonly namespace: readonly NamespaceItem[];
  readonly bodies: readonly ExpressionScope[];
  readonly narrowed: ReadonlyMap<string, Nullability>;
  readonly grouped: ReadonlySet<string>;
  readonly windowInput: ExpressionScope | null;
  readonly joinTypes: JoinTypes;
  readonly rejectedByWhere: readonly RejectedKey[];
  readonly aggregateInputOf: Query | null;
  readonly countedGroup: Query | null;
  readonly enclosingFunctions: readonly Oid[];
  readonly searchPath: readonly string[];
  readonly searchPathSetting: readonly string[];
  readonly user: string;
}

export type ColumnSource =
  | {
      readonly kind: "stored";
      readonly relation: CatalogRelation;
      readonly column: CatalogRelationColumn;
      readonly inherited: boolean;
      readonly write: ColumnWrite;
      readonly generation: (() => Nullability | null) | null;
    }
  | {
      readonly kind: "known";
      readonly nullability: Nullability;
      readonly typeOid?: Oid;
      readonly elements?: Nullability;
      readonly depth?: number | null;
    }
  | { readonly kind: "slot"; readonly scope: ExpressionScope; readonly slot: Slot }
  | DerivedSource;

interface Located {
  readonly scope: ExpressionScope;
  readonly item: NamespaceItem | null;
  readonly slot: Slot | "row" | null;
}

interface ResolveRowNullabilityOptions {
  readonly scope: ExpressionScope;
  readonly owner: ExpressionScope;
  readonly entry: RangeEntry | null;
}

type Reference =
  | {
      readonly kind: "column";
      readonly key: string;
      readonly nullability: Nullability;
      readonly type: CatalogType | undefined;
    }
  | { readonly kind: "row"; readonly nullability: Nullability }
  | { readonly kind: "unresolved"; readonly type: CatalogType | undefined };

interface AddNarrowedKeysOptions {
  readonly scope: ExpressionScope;
  readonly keys: readonly RejectedKey[];
  readonly by: NarrowedBy;
}

interface ToArgumentsKeyOptions {
  readonly scope: ExpressionScope;
  readonly head: string;
  readonly args: readonly Node[];
}

interface AddGroupedKeysOptions {
  readonly scope: ExpressionScope;
  readonly keys: readonly string[];
}

export type ArgType = CatalogType | "unknown-literal" | null;

export function isType(type: ArgType): type is CatalogType {
  return type !== null && type !== "unknown-literal";
}

interface FindQualifiedOptions {
  readonly scope: ExpressionScope | null;
  readonly qualifier: string;
  readonly name: string | undefined;
}

type IsNamed = (member: Node) => boolean;

interface IsNulledBelowOwnerOptions {
  readonly scope: ExpressionScope | null;
  readonly owner: ExpressionScope;
  readonly key: string;
}

interface FindOuterJoinNullabilityOptions {
  readonly scope: ExpressionScope;
  readonly entry: RangeEntry;
  readonly joinTypes: JoinTypes;
}

class ScopeReferenceResolver {
  resolveOrigin(scope: ExpressionScope, value: Node | undefined): Origin {
    const [key, body] = ast.getEntry(value);

    switch (key) {
      case "ColumnRef":
        return this.getLocatedOrigin(this.findLocated(scope, body));
      case "A_Const":
      case "A_Expr":
        return "computed";
      case "FuncCall":
        return ast.hasAggregateSyntax(body) ? "computed" : null;
      default:
        return null;
    }
  }

  findStarredItems(
    scope: ExpressionScope,
    columnRef: ColumnRef | undefined,
  ): readonly NamespaceItem[] | null {
    const fields = columnRef?.fields ?? [];

    if (!ast.isStar(fields.at(-1))) {
      return null;
    }

    if (fields.length === 1) {
      return scope.namespace.filter((item) => item.columnsVisible);
    }

    const [qualifier] = fields;
    const named = scope.namespace.find((item) => item.name === ast.getSval(qualifier));
    return [fields.length === 2 ? (named ?? UNKNOWN_ITEM) : UNKNOWN_ITEM];
  }

  findStarredRow(scope: ExpressionScope, columnRef: ColumnRef | undefined): NamespaceItem | null {
    const [item, ...rest] = this.findStarredItems(scope, columnRef) ?? [];
    const isRow = item !== undefined && rest.length === 0 && !this.findScalarFunctionSlot(item);
    return isRow ? item : null;
  }

  toArgumentRef(number: number): ColumnRef {
    return { fields: ast.buildNames([ARGUMENTS, `$${number}`]) };
  }

  findLocated(scope: ExpressionScope, columnRef: ColumnRef | undefined): Located | null {
    const fields = columnRef?.fields ?? [];
    const [first, second] = fields.map((field) => ast.getSval(field));

    if (first === undefined || fields.length > 2) {
      return null;
    }

    if (fields.length === 2) {
      return this.findQualified({ scope, qualifier: first, name: second });
    }

    const bare = this.findBare(scope, first);
    return bare === "maybe" ? null : (bare ?? this.findRow(scope, first));
  }

  resolveReferenceOrigin(scope: ExpressionScope, columnRef: ColumnRef | undefined): Origin {
    return this.getLocatedOrigin(this.findLocated(scope, columnRef));
  }

  findOwningScope(
    scope: ExpressionScope,
    columnRef: ColumnRef | undefined,
  ): ExpressionScope | null {
    return this.findLocated(scope, columnRef)?.scope ?? null;
  }

  hasGroupingSets(query: Query): boolean {
    return (query.groupClause ?? []).some((item) => ast.unwrap(item, "GroupingSet") !== undefined);
  }

  toShape(scope: ExpressionScope, node: Node | undefined): string | undefined {
    return JSON.stringify(node, (field, value: object | undefined) => {
      switch (field) {
        case "ColumnRef":
          return this.toColumnShape(scope, value);
        case "subselect":
          return this.toLiteralKey(value);
        default:
          return UNCOMPARED.test(field) ? undefined : value;
      }
    });
  }

  private toLooseShape(scope: ExpressionScope, node: Node | undefined): string | undefined {
    return JSON.stringify(node, (field, value: object | undefined) => {
      switch (field) {
        case "ColumnRef": {
          const reference = this.resolveReference(scope, value);
          return reference.kind === "column" ? reference.key : ast.toLooseShape(value);
        }
        case "subselect":
          return ast.toLooseShape(value);
        default:
          return ast.removeSpelling(field, value);
      }
    });
  }

  findGroupingNull(scope: ExpressionScope, node: Node | undefined): Nullability | null {
    if (
      ast.unwrap(node, "ColumnRef") !== undefined ||
      scope.aggregateInputOf === scope.query ||
      !this.hasGroupingSets(scope.query)
    ) {
      return null;
    }

    const shape = this.toShape(scope, node);
    const looseShape = ast.hasNode(node, "ColumnRef") ? this.toLooseShape(scope, node) : null;

    const isSame: IsNamed = (member) => {
      return this.toShape(scope, this.findGroupedExpression(scope, member)) === shape;
    };

    const constants = ast.listConstants(node).join();
    const needsMatch = this.hasUngroupedColumn(scope, node);

    const isAlike: IsNamed = (member) => {
      const grouped = this.findGroupedExpression(scope, member);
      const isColumn = ast.unwrap(grouped, "ColumnRef") !== undefined;
      const isSameShape = !isColumn && this.toLooseShape(scope, grouped) === looseShape;

      return (
        grouped === undefined ||
        this.toShape(scope, grouped) === shape ||
        (isSameShape && (needsMatch || ast.listConstants(grouped).join() === constants))
      );
    };

    const items = scope.query.groupClause ?? [];

    const isNulled =
      items.some((item) => this.isEverGrouped(item, isAlike)) &&
      !items.some((item) => this.isAlwaysGrouped(item, isSame));

    return isNulled ? GROUPING_SET_NULLED : null;
  }

  private hasUngroupedColumn(scope: ExpressionScope, node: Node | undefined): boolean {
    return ast.collectNodes(node, "ColumnRef").some((columnRef) => {
      const key = this.toColumnShape(scope, columnRef);

      const isNamed: IsNamed = (member) => {
        const grouped = ast.unwrap(this.findGroupedExpression(scope, member), "ColumnRef");
        return this.toColumnShape(scope, grouped) === key;
      };

      return !(scope.query.groupClause ?? []).some((item) => this.isEverGrouped(item, isNamed));
    });
  }

  hasEmptyGroupingSet(query: Query): boolean {
    return (
      this.hasGroupingSets(query) &&
      (query.groupClause ?? []).every((item) => this.canGroupNothing(item))
    );
  }

  toTargetKey({ entry, column }: SlotTarget) {
    return `${entry.id}:${column.attnum}`;
  }

  findArmScope(scope: ExpressionScope, key: "larg" | "rarg") {
    return scope.bodies.find((body) => body.query === scope.query[key]);
  }

  resolveSlotSource(source: ColumnSource | null | undefined): ColumnSource | null {
    if (source?.kind !== "slot") {
      return source ?? null;
    }

    return this.resolveSlotSource(source.slot.target?.column.source);
  }

  resolveRowNullability({ scope, owner, entry }: ResolveRowNullabilityOptions): Nullability {
    if (entry === null || this.canBeScalarValue(entry) || this.hasGroupingSets(owner.query)) {
      return UNPROVEN;
    }

    return this.findOuterJoinNullability({ scope, entry, joinTypes: owner.joinTypes }) ?? WHOLE_ROW;
  }

  private canBeScalarValue({ body, relation, columns: [only, ...rest] }: RangeEntry): boolean {
    return body === null && relation === null && rest.length === 0 && only?.source === null;
  }

  resolveSourceNullability(scope: ExpressionScope, source: ColumnSource | null): Nullability {
    if (source === null) {
      return UNPROVEN;
    }

    switch (source.kind) {
      case "stored":
        return source.generation?.() ?? scope.catalog.resolveNullability(source);
      case "known":
        return source.nullability;
      case "slot":
        return this.resolveSlotNullability(source.scope, source.slot) ?? UNPROVEN;
      default:
        return source.scope.derived.resolve(source);
    }
  }

  resolveSlotNullability(scope: ExpressionScope, slot: Slot): Nullability | null {
    return slot.target === null ? null : this.resolveTargetNullability(scope, slot.target);
  }

  findColumnType(catalog: CatalogSnapshotAccessor, column: RangeColumn): CatalogType | undefined {
    const traced =
      typeof column.origin === "object" ? catalog.findStoredColumn(column.origin) : null;

    const oid = (column.stored ?? traced?.column)?.typeOid;
    return oid === undefined ? undefined : catalog.snapshot.types.get(oid);
  }

  resolveReference(scope: ExpressionScope, columnRef: ColumnRef | undefined): Reference {
    if (ast.hasStar(columnRef)) {
      return ROW;
    }

    const located = this.findLocated(scope, columnRef);

    if (located?.slot === "row") {
      const entry = located.item?.entry ?? null;

      return {
        kind: "row",
        nullability: this.resolveRowNullability({ scope, owner: located.scope, entry }),
      };
    }

    const target = located?.slot?.target;

    if (located === null || target === null || target === undefined) {
      return UNRESOLVED;
    }

    const nullability = this.resolveTargetNullability(located.scope, target);
    const type = this.findColumnType(scope.catalog, target.column);

    if (nullability === null) {
      return { kind: "unresolved", type };
    }

    const key = this.toTargetKey(target);

    return {
      kind: "column",
      key,
      nullability: this.isNulledBelowOwner({ scope, owner: located.scope, key })
        ? GROUPING_SET_NULLED
        : nullability,
      type,
    };
  }

  addNarrowedKeys({ scope, keys, by }: AddNarrowedKeysOptions): ExpressionScope {
    if (keys.length === 0) {
      return scope;
    }

    return {
      ...scope,
      narrowed: new Map([
        ...scope.narrowed,
        ...keys.map(({ key, builtins }) => [key, buildNarrowed(by, builtins)] as const),
      ]),
    };
  }

  addGroupedKeys({ scope, keys }: AddGroupedKeysOptions): ExpressionScope {
    if (keys.length === 0) {
      return scope;
    }

    return { ...scope, grouped: new Set([...scope.grouped, ...keys]) };
  }

  findNarrowed(scope: ExpressionScope, key: string): Nullability | undefined {
    const narrowed = scope.narrowed.get(key);
    const proof = narrowed?.kind === "nonnull" ? narrowed.proof : null;
    const filtersInput = proof?.kind === "narrowed" && INPUT_FILTERS.has(proof.by);
    return filtersInput && aggregates.isRowKeptWithoutInput(scope) ? undefined : narrowed;
  }

  findNarrowedExpression(scope: ExpressionScope, node: Node | undefined) {
    const expression = scope.narrowed.size === 0 ? null : this.toExpressionKey(scope, node);

    if (expression === null || this.isNulledByGroupingSets(scope, expression.key)) {
      return undefined;
    }

    const narrowed = this.findNarrowed(scope, expression.key);

    if (narrowed?.kind !== "nonnull" || narrowed.proof.kind !== "narrowed") {
      return narrowed;
    }

    return buildNarrowed(narrowed.proof.by, [...expression.builtins, ...narrowed.proof.builtins]);
  }

  toExpressionKey(scope: ExpressionScope, node: Node | undefined): RejectedKey | null {
    const [kind, body] = ast.getEntry(node);

    if (kind === "A_Const") {
      return { key: this.toLiteralKey(body), builtins: [] };
    }

    if (kind !== "ColumnRef" && scope.catalog.hasVolatileImplicitCast) {
      return null;
    }

    if (kind === "TypeCast" && scope.builtins.isBuiltinCast(scope, body)) {
      const arg = this.toExpressionKey(scope, body.arg);

      return arg === null
        ? null
        : {
            key: `(${arg.key})::${this.toLiteralKey(body.typeName)}`,
            builtins: [...scope.builtins.listCastBuiltins(scope, body), ...arg.builtins],
          };
    }

    if (kind === "A_Expr") {
      return this.toOperationKey(scope, body);
    }

    if (kind === "FuncCall") {
      return this.toAggregateKey(scope, body) ?? this.toCallKey(scope, body);
    }

    if (kind === "CoalesceExpr") {
      return this.toArgumentsKey({ scope, head: "coalesce", args: body.args ?? [] });
    }

    const reference = kind === "ColumnRef" ? this.resolveReference(scope, body) : null;
    return reference?.kind === "column" ? { key: reference.key, builtins: [] } : null;
  }

  private toAggregateKey(scope: ExpressionScope, call: FuncCall): RejectedKey | null {
    const name = ast.getBuiltinName(call.funcname) ?? "";
    const isAggregate = call.over === undefined && AGGREGATE_NAMES.has(name);
    const inputs = [call.args, call.agg_order, call.agg_filter];
    const calls = ast.collectNodes(inputs, "FuncCall");
    const operations = ast.collectNodes(inputs, "A_Expr");
    const casts = ast.collectNodes(inputs, "TypeCast");

    const isRepeatable =
      calls.every((input) => scope.builtins.isNonVolatileCall(input)) &&
      operations.every((input) => scope.builtins.isNonVolatileOperation(input)) &&
      casts.every((input) => scope.builtins.isBuiltinCast(scope, input));

    if (!isAggregate || !isRepeatable || !scope.builtins.isBuiltinCall(scope, call)) {
      return null;
    }

    const shape = this.toShape(scope, { FuncCall: call });
    return shape === undefined ? null : { key: shape, builtins: [] };
  }

  resolveArgType(scope: ExpressionScope, node: Node | undefined): ArgType {
    const constant = ast.unwrap(node, "A_Const");

    if (constant?.isnull === true || constant?.sval !== undefined) {
      return "unknown-literal";
    }

    if (constant?.ival !== undefined) {
      return this.findTypeByName(scope.catalog, "int4");
    }

    if (constant?.boolval !== undefined) {
      return this.findTypeByName(scope.catalog, "bool");
    }

    const decimal = constant?.fval?.fval;

    if (decimal !== undefined) {
      return this.findTypeByName(scope.catalog, toDecimalTypeName(decimal));
    }

    const cast = ast.unwrap(node, "TypeCast");

    if (cast !== undefined) {
      return scope.catalog.findCastType(cast.typeName);
    }

    const array = ast.unwrap(node, "A_ArrayExpr");

    if (array !== undefined) {
      return this.findArrayType(scope, array.elements ?? []);
    }

    const reference = this.resolveReference(scope, ast.unwrap(node, "ColumnRef"));
    return reference.kind === "row" ? null : (reference.type ?? null);
  }

  private buildSystemSlot(entry: RangeEntry, name: string): Slot {
    const attnum = -1 - SYSTEM_COLUMNS.indexOf(name);

    const column = {
      name,
      attnum,
      origin: null,
      stored: null,
      source: SYSTEM_VALUE,
      fromFunctionBody: false,
      rowField: false,
    };

    return { name, target: { entry, column } };
  }

  private listExposures(item: NamespaceItem, name: string): readonly (Slot | null)[] | "maybe" {
    const slots = item.slots.filter((slot) => slot.name === name);

    if (slots.length > 0) {
      return slots;
    }

    const { entry } = item;

    if (entry?.relation && SYSTEM_COLUMNS.includes(name)) {
      return SYSTEM_COLUMN_KINDS.has(entry.relation.kind)
        ? [this.buildSystemSlot(entry, name)]
        : "maybe";
    }

    return item.complete && item.slots.every((slot) => slot.name !== null) ? [] : "maybe";
  }

  private findBare(scope: ExpressionScope | null, name: string): Located | "maybe" | null {
    if (scope === null) {
      return null;
    }

    const found = scope.namespace
      .filter((item) => item.columnsVisible)
      .map((item) => ({ item, slots: this.listExposures(item, name) }));

    const hits = found.flatMap(({ item, slots }) => {
      return slots === "maybe" ? [] : slots.map((slot) => ({ item, slot }));
    });

    const [hit, ...others] = hits;

    if (others.length > 0) {
      return { scope, item: null, slot: null };
    }

    if (hit !== undefined) {
      return { scope, ...hit };
    }

    return found.some(({ slots }) => slots === "maybe")
      ? "maybe"
      : this.findBare(scope.outer, name);
  }

  private findQualified({ scope, qualifier, name }: FindQualifiedOptions): Located | null {
    if (scope === null) {
      return null;
    }

    const items = scope.namespace.filter((item) => item.name === qualifier);

    if (items.length === 0) {
      return this.findQualified({ scope: scope.outer, qualifier, name });
    }

    if (items.length > 1) {
      return { scope, item: null, slot: null };
    }

    const [item] = items;

    if (name === undefined) {
      return { scope, item, slot: "row" };
    }

    const slots = this.listExposures(item, name);
    const [only = null, ...rest] = slots === "maybe" ? [] : slots;
    return { scope, item, slot: rest.length === 0 ? only : null };
  }

  private findRow(scope: ExpressionScope | null, name: string): Located | null {
    if (scope === null) {
      return null;
    }

    const item = scope.namespace.find((candidate) => candidate.name === name);

    if (item === undefined) {
      return this.findRow(scope.outer, name);
    }

    return { scope, item, slot: this.findScalarFunctionSlot(item) ?? "row" };
  }

  private findScalarFunctionSlot({ entry, slots: [only, ...rest] }: NamespaceItem): Slot | null {
    const functionLike = rest.length === 0 && entry?.body === null && entry.relation === null;
    const column = functionLike ? only?.target?.column : undefined;
    const scalar = column?.origin === "computed" && !column.rowField;
    return scalar ? (only ?? null) : null;
  }

  private getLocatedOrigin(located: Located | null): Origin {
    if (located?.slot !== "row") {
      return located?.slot?.target?.column.origin ?? null;
    }

    const relation = located.item?.entry?.relation;

    if (relation === null || relation === undefined) {
      return "computed";
    }

    return { table: relation.oid, column: 0 };
  }

  private canGroupNothing(item: Node): boolean {
    const set = ast.unwrap(item, "GroupingSet");
    const members = set?.content ?? [];

    return (
      set !== undefined &&
      (set.kind !== SETS || members.some((member) => this.canGroupNothing(member)))
    );
  }

  private isAlwaysGrouped(item: Node, isNamed: IsNamed): boolean {
    const set = ast.unwrap(item, "GroupingSet");

    if (set !== undefined) {
      return (
        set.kind === SETS &&
        (set.content ?? []).every((member) => this.isAlwaysGrouped(member, isNamed))
      );
    }

    return listRowMembers(item).some(isNamed);
  }

  private isEverGrouped(item: Node, isNamed: IsNamed): boolean {
    const set = ast.unwrap(item, "GroupingSet");

    return set === undefined
      ? listRowMembers(item).some(isNamed)
      : (set.content ?? []).some((member) => this.isEverGrouped(member, isNamed));
  }

  private isNulledByGroupingSets(scope: ExpressionScope, key: string): boolean {
    if (
      scope.aggregateInputOf === scope.query ||
      scope.grouped.has(key) ||
      !this.hasGroupingSets(scope.query)
    ) {
      return false;
    }

    const isNamed = this.isNamedKey(scope, key);
    return !(scope.query.groupClause ?? []).some((item) => this.isAlwaysGrouped(item, isNamed));
  }

  private isNulledBelowOwner({ scope, owner, key }: IsNulledBelowOwnerOptions): boolean {
    if (scope === null || scope === owner) {
      return false;
    }

    const isNamed = this.isNamedKey(scope, key);

    const isGrouped = (scope.query.groupClause ?? []).some((item) => {
      return this.isEverGrouped(item, isNamed);
    });

    return (
      (isGrouped && this.isNulledByGroupingSets(scope, key)) ||
      this.isNulledBelowOwner({ scope: scope.outer, owner, key })
    );
  }

  private isNamedKey(scope: ExpressionScope, key: string): IsNamed {
    return (member) => {
      const grouped = ast.unwrap(this.findGroupedExpression(scope, member), "ColumnRef");
      const target = this.findColumnTarget(scope, grouped);
      return target !== null && this.toTargetKey(target) === key;
    };
  }

  private isInputColumn(scope: ExpressionScope, columnRef: ColumnRef): boolean {
    const isLocal = this.findLocated(scope, columnRef)?.scope === scope;
    return isLocal && this.findColumnTarget(scope, columnRef) !== null;
  }

  private findColumnTarget(scope: ExpressionScope, columnRef: ColumnRef | undefined) {
    const slot = this.findLocated(scope, columnRef)?.slot;
    return slot === "row" ? null : (slot?.target ?? null);
  }

  private findGroupedExpression(scope: ExpressionScope, member: Node): Node | undefined {
    const targets = (ast.getTargetList(scope.query) ?? []).map((target) => {
      return ast.unwrap(target, "ResTarget");
    });

    const position = ast.unwrap(member, "A_Const")?.ival?.ival;

    if (position !== undefined) {
      const hasStar = targets.some((target) => ast.hasStar(ast.unwrap(target?.val, "ColumnRef")));
      return hasStar ? undefined : targets[position - 1]?.val;
    }

    const columnRef = ast.unwrap(member, "ColumnRef");
    const [name, ...qualified] = ast.listNames(columnRef?.fields);

    if (columnRef === undefined || qualified.length > 0 || this.isInputColumn(scope, columnRef)) {
      return member;
    }

    const named = targets.find((target) => {
      const [targetName] = resolveTargetName(target) ?? [];
      return targetName === name;
    });

    return named?.val ?? member;
  }

  private findOuterJoinNullability({
    scope,
    entry,
    joinTypes,
  }: FindOuterJoinNullabilityOptions): Nullability | null {
    if (
      this.findPresentRow(scope, entry) !== undefined ||
      !joins.isNulled(entry.nulledBy, joinTypes)
    ) {
      return null;
    }

    return { kind: "nullable", reason: { kind: "outer-join", rangeEntry: entry.name } };
  }

  private findPresentRow(scope: ExpressionScope, entry: RangeEntry) {
    const keys = [...scope.narrowed.keys()].filter((key) => key.startsWith(`${entry.id}:`));
    return keys.map((key) => this.findNarrowed(scope, key)).find((proof) => proof !== undefined);
  }

  private resolveTargetNullability(
    scope: ExpressionScope,
    { entry, column }: SlotTarget,
  ): Nullability | null {
    const key = this.toTargetKey({ entry, column });

    if (this.isNulledByGroupingSets(scope, key)) {
      return GROUPING_SET_NULLED;
    }

    const joinNulled = this.findOuterJoinNullability({ scope, entry, joinTypes: scope.joinTypes });

    const known = this.findNarrowed(scope, key) ?? joinNulled;

    const resolved = known ?? this.resolveColumnSourceNullability(scope, column);

    if (
      resolved?.kind !== "nonnull" ||
      resolved.proof.kind === "narrowed" ||
      entry.nulledBy.length === 0
    ) {
      return resolved;
    }

    const present = joins.isNulled(entry.nulledBy, scope.joinTypes)
      ? this.findPresentRow(scope, entry)
      : undefined;

    const kept = present
      ? listBuiltins(present)
      : entry.nulledBy.flatMap(({ join }) => scope.joinTypes.get(join)?.builtins ?? []);

    return buildNarrowed("outer-join", [...listBuiltins(resolved), ...kept]);
  }

  private resolveColumnSourceNullability(
    scope: ExpressionScope,
    { stored, source, fromFunctionBody }: RangeColumn,
  ): Nullability | null {
    const sourced = source === null ? null : this.resolveSourceNullability(scope, source);
    const elsewhere = stored !== null || fromFunctionBody;
    return sourced === null || !elsewhere ? sourced : removeBuiltins(sourced);
  }

  private toColumnShape(scope: ExpressionScope, columnRef: ColumnRef | undefined): string {
    const reference = this.resolveReference(scope, columnRef);
    return reference.kind === "column" ? reference.key : this.toLiteralKey(columnRef);
  }

  private toLiteralKey(node: object | undefined): string {
    return JSON.stringify(node, (field, value: unknown) => {
      return UNCOMPARED.test(field) ? undefined : value;
    });
  }

  private toOperationKey(scope: ExpressionScope, expression: A_Expr): RejectedKey | null {
    const isOperator = expression.kind === "AEXPR_OP";

    if (!isOperator || !scope.builtins.isBuiltinOperation(scope, expression)) {
      return null;
    }

    const operands = [expression.lexpr, expression.rexpr].filter((operand) => {
      return operand !== undefined;
    });

    const head = this.toLiteralKey(expression.name);
    const key = this.toArgumentsKey({ scope, head, args: operands });

    if (key === null) {
      return null;
    }

    return {
      key: key.key,
      builtins: [...scope.builtins.listOperationBuiltins(scope, expression), ...key.builtins],
    };
  }

  private toCallKey(scope: ExpressionScope, call: FuncCall): RejectedKey | null {
    const special = ast.hasAggregateSyntax(call) || call.func_variadic !== undefined;

    if (special || !scope.builtins.isNonVolatileCall(call)) {
      return null;
    }

    const head = `call ${this.toLiteralKey(call.funcname)}`;
    return this.toArgumentsKey({ scope, head, args: call.args ?? [] });
  }

  private toArgumentsKey({ scope, head, args }: ToArgumentsKeyOptions): RejectedKey | null {
    const keys = args.map((arg) => this.toExpressionKey(scope, arg));

    if (!keys.every((key) => key !== null)) {
      return null;
    }

    return {
      key: `(${[head, ...keys.map(({ key }) => key)].join(" ")})`,
      builtins: keys.flatMap(({ builtins }) => builtins),
    };
  }

  private findTypeByName(catalog: CatalogSnapshotAccessor, name: string | undefined) {
    return catalog.findType(["pg_catalog"], name) ?? null;
  }

  private findArrayType(scope: ExpressionScope, elements: readonly Node[]): ArgType {
    const types = elements.map((element) => scope.builtins.resolveType(scope, element));
    const element = scope.builtins.findCommonType(types);

    if (!isType(element)) {
      return null;
    }

    return isArrayType(element) ? element : scope.catalog.findArrayType(element.oid);
  }
}

export const scopes = new ScopeReferenceResolver();

export class SourceCache<Value> {
  private readonly values = new WeakMap<ColumnSource, { readonly value: Value }>();

  resolve(given: ColumnSource | null, build: (source: ColumnSource | null) => Value): Value {
    const source = scopes.resolveSlotSource(given);

    if (source === null) {
      return build(source);
    }

    const { value } = this.values.get(source) ?? { value: build(source) };
    this.values.set(source, { value });
    return value;
  }
}

const UNKNOWN_ITEM: NamespaceItem = {
  name: null,
  entry: null,
  slots: [],
  complete: false,
  columnsVisible: false,
};

const AGGREGATE_NAMES = new Set(aggregateRules.map((rule) => rule.name));
export const SYSTEM_COLUMNS = ["ctid", "xmin", "cmin", "xmax", "cmax", "tableoid"];
const SYSTEM_COLUMN_KINDS = new Set(["table", "partitioned", "materialized-view"]);

const SYSTEM_VALUE = {
  kind: "known",
  nullability: buildNonnull("system-column-never-null"),
} as const;

const UNRESOLVED: Reference = { kind: "unresolved", type: undefined };
const INPUT_FILTERS: ReadonlySet<NarrowedBy> = new Set(["where", "join-on"]);

const ROW: Reference = { kind: "row", nullability: UNPROVEN };

export const GROUPING_SET_NULLED = buildNullable("grouping-sets-can-be-null");
export const ARGUMENTS = "";

function listRowMembers(item: Node): readonly Node[] {
  const row = ast.unwrap(item, "RowExpr");
  return row?.row_format === "COERCE_IMPLICIT_CAST" ? (row.args ?? []) : [item];
}

const SETS = "GROUPING_SET_SETS";

const WHOLE_ROW = buildNonnull("whole-row-reference-never-null");

const LARGEST_BIGINT = 9223372036854775807n;

function toDecimalTypeName(text: string): string | undefined {
  if (/^\d+$/.test(text)) {
    return BigInt(text) <= LARGEST_BIGINT ? "int8" : "numeric";
  }

  return /^[\d.]+(e[+-]?\d+)?$/i.test(text) ? "numeric" : undefined;
}
