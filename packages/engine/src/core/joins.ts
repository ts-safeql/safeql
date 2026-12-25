import type { JoinExpr, Node } from "@pgsql/types";
import type { ColumnSource, ExpressionScope } from "./scope";
import type { NamespaceItem, Slot } from "./relations";
import { buildNonnull, type RejectedKey, type BuiltinCall } from "./rules";
import { scopes } from "./scope";
import { aggregates } from "./aggregates";
import { ast } from "./ast";

type JoinSide = "left" | "right";

type JoinKey = JoinExpr | "returning";

export interface Nulling {
  readonly join: JoinKey;
  readonly type: string;
  readonly side: JoinSide;
}

interface AddNullingOptions {
  readonly outer: readonly Nulling[];
  readonly join: JoinExpr;
  readonly type: string;
  readonly side: JoinSide;
}

type RejectedKeys = readonly RejectedKey[];

interface JoinDecision {
  readonly type: string;
  readonly builtins: readonly BuiltinCall[];
  readonly rejected: RejectedKeys;
}

export type JoinTypes = ReadonlyMap<JoinKey, JoinDecision>;

export type JoinTree =
  | { readonly kind: "leaf"; readonly entries: readonly string[] }
  | {
      readonly kind: "join";
      readonly join: JoinExpr;
      readonly type: string;
      readonly quals: Node | undefined;
      readonly sides: readonly NamespaceItem[];
      readonly namespace: readonly NamespaceItem[];
      readonly left: JoinTree;
      readonly right: JoinTree;
    };

export type JoinNode = Extract<JoinTree, { readonly kind: "join" }>;

type RejectedBy = (join: JoinNode) => RejectedKeys;

interface TightenJoinTypesOptions {
  readonly trees: readonly JoinTree[];
  readonly where: RejectedKeys;
  readonly rejectedBy: RejectedBy;
}

interface CollectInnerJoinRejectedOptions {
  readonly trees: readonly JoinTree[];
  readonly joinTypes: JoinTypes;
}

interface ResolvePassedDownKeysOptions {
  readonly type: string;
  readonly upper: RejectedKeys;
  readonly local: RejectedKeys;
}

interface TightenTreeOptions {
  readonly tree: JoinTree;
  readonly upper: RejectedKeys;
  readonly rejectedBy: RejectedBy;
  readonly reduced: Map<JoinKey, JoinDecision>;
}

type StoredColumn = Extract<ColumnSource, { kind: "stored" }>;

type KeyPair = readonly (Slot | null | undefined)[];

interface IsAlwaysMatchingOptions {
  readonly scope: ExpressionScope;
  readonly tree: JoinNode;
  readonly pair: KeyPair;
}

interface BuildMatchedTargetOptions {
  readonly strict: boolean;
  readonly type: string;
  readonly found: readonly Slot[][];
}

interface ResolvePresentNullabilityOptions {
  readonly scope: ExpressionScope;
  readonly slot: Slot;
  readonly joins: readonly JoinKey[];
}

interface BuildFullMergedTargetOptions {
  readonly level: ExpressionScope;
  readonly tree: JoinNode;
  readonly keys: readonly Slot[];
}

interface BuildMergedSlotOptions {
  readonly level: ExpressionScope;
  readonly tree: JoinNode;
  readonly name: string;
}

class JoinNullingResolver {
  addNulling({ outer, join, type, side }: AddNullingOptions): readonly Nulling[] {
    return NULLED_SIDES[type]?.includes(side) ? [...outer, { join, type, side }] : outer;
  }

  isNulled(nullings: readonly Nulling[], joinTypes: JoinTypes): boolean {
    return nullings.some(({ join, type, side }) => {
      return NULLED_SIDES[joinTypes.get(join)?.type ?? type]?.includes(side);
    });
  }

  tightenJoinTypes({ trees, where, rejectedBy }: TightenJoinTypesOptions): JoinTypes {
    const reduced = new Map<JoinKey, JoinDecision>();
    for (const tree of trees) this.tightenTree({ tree, upper: where, rejectedBy, reduced });
    return reduced;
  }

  collectInnerJoinRejected({ trees, joinTypes }: CollectInnerJoinRejectedOptions): RejectedKeys {
    return trees.flatMap((tree): RejectedKeys => {
      if (tree.kind === "leaf") {
        return [];
      }

      const decision = joinTypes.get(tree.join);
      const type = decision?.type ?? tree.type;
      const sides = (["left", "right"] as const).filter((s) => !NULLED_SIDES[type]?.includes(s));

      const below = this.collectInnerJoinRejected({
        trees: sides.map((side) => tree[side]),
        joinTypes,
      });

      if (type !== INNER) {
        return below;
      }

      const { builtins: kept = [], rejected = [] } = decision ?? {};

      const local = rejected.map(({ key, builtins }) => ({
        key,
        builtins: [...new Set([...kept, ...builtins])],
      }));

      return [...local, ...below];
    });
  }

  resolveSelfMatchedJoinTypes(scope: ExpressionScope, trees: readonly JoinTree[]) {
    const joinTypes = new Map(scope.joinTypes);

    const walk = (tree: JoinTree): void => {
      if (tree.kind === "leaf") {
        return;
      }

      walk(tree.left);
      walk(tree.right);

      const decision = joinTypes.get(tree.join);

      if (decision?.type !== LEFT) {
        return;
      }

      const on = { ...scope, joinTypes, namespace: tree.namespace };

      if (this.isEveryRowMatched(on, tree)) {
        const equality = ast.unwrap(tree.quals, "A_Expr");
        const builtins = equality ? scope.builtins.listOperationBuiltins(on, equality) : [];
        joinTypes.set(tree.join, { ...decision, type: INNER, builtins });
      }
    };

    for (const tree of trees) walk(tree);
    return joinTypes;
  }

  buildJoinedItem(level: ExpressionScope, tree: JoinNode): NamespaceItem {
    const { alias } = tree.join;
    const renames = ast.listNames(alias?.colnames);
    const merged = this.resolveMergedNames(tree.join, tree.sides);

    const rest = tree.sides
      .flatMap((side) => side.slots)
      .filter((slot) => slot.name === null || !merged?.includes(slot.name));

    const mergedSlots = (merged ?? []).map((each) => {
      return this.buildMergedSlot({ level, tree, name: each });
    });

    const slots = merged === null ? [] : [...mergedSlots, ...rest];

    return {
      name: alias?.aliasname ?? null,
      entry: null,
      slots: slots.map((slot, index) => ({ ...slot, name: renames[index] ?? slot.name })),
      complete: merged !== null && tree.sides.every((side) => side.complete),
      columnsVisible: true,
    };
  }

  listUsingRejected(scope: ExpressionScope, tree: JoinNode): RejectedKeys {
    const names = this.resolveMergedNames(tree.join, tree.sides) ?? [];

    return names.flatMap((name) => {
      const found = tree.sides.map((side) => side.slots.filter((slot) => slot.name === name));
      const keys = found.flatMap((slots) => (slots.length === 1 ? slots : []));
      const types = keys.map((key) => this.findKeyType(scope, key));

      if (keys.length !== tree.sides.length || !scope.builtins.isBuiltinEquality(types)) {
        return [];
      }

      return keys.flatMap(({ target }) => {
        return target === null ? [] : [{ key: scopes.toTargetKey(target), builtins: [] }];
      });
    });
  }

  keepMatchedRows(scope: ExpressionScope, joins: readonly JoinKey[]): ExpressionScope {
    const joinTypes = new Map([
      ...scope.joinTypes,
      ...joins.map((join) => [join, { type: INNER, builtins: [], rejected: [] }] as const),
    ]);

    return { ...scope, joinTypes };
  }

  isEitherSidePresent(scope: ExpressionScope, args: readonly Node[]): boolean {
    const present = args.flatMap((arg) => {
      const located = scopes.findLocated(scope, ast.unwrap(arg, "ColumnRef"));
      const slot = typeof located?.slot === "object" ? located.slot : null;
      const [last, ...outer] = [...(slot?.target?.entry.nulledBy ?? [])].reverse();

      if (located?.scope !== scope || !slot || !last || this.isNulled(outer, scope.joinTypes)) {
        return [];
      }

      const kind = this.resolvePresentNullability({ scope, slot, joins: [last.join] });
      return kind === "nonnull" ? [last] : [];
    });

    return present.some((a) => present.some((b) => a.join === b.join && a.side !== b.side));
  }

  private collectEntries(tree: JoinTree): readonly string[] {
    if (tree.kind === "leaf") {
      return tree.entries;
    }

    return [...this.collectEntries(tree.left), ...this.collectEntries(tree.right)];
  }

  private findRejectedKey(tree: JoinTree, keys: RejectedKeys) {
    const prefixes = this.collectEntries(tree).map((entry) => `${entry}:`);
    return keys.find(({ key }) => prefixes.some((prefix) => key.startsWith(prefix)));
  }

  private resolvePassedDownKeys({ type, upper, local }: ResolvePassedDownKeysOptions) {
    const inner = [...local, ...upper];

    if (type === INNER) {
      return [inner, inner];
    }

    if (type === LEFT) {
      return [upper, local];
    }

    return type === RIGHT ? [local, upper] : [[], []];
  }

  private tightenTree({ tree, upper, rejectedBy, reduced }: TightenTreeOptions): void {
    if (tree.kind === "leaf") {
      return;
    }

    const leftRejected = this.findRejectedKey(tree.left, upper);
    const rightRejected = this.findRejectedKey(tree.right, upper);
    const type = REDUCED[tree.type]?.(!!leftRejected, !!rightRejected) ?? tree.type;

    const builtins =
      type === tree.type
        ? []
        : [
            ...(tree.type === LEFT ? [] : (leftRejected?.builtins ?? [])),
            ...(tree.type === RIGHT ? [] : (rightRejected?.builtins ?? [])),
          ];

    const local = type === FULL ? [] : rejectedBy(tree);
    reduced.set(tree.join, { type, builtins, rejected: local });
    const [left, right] = this.resolvePassedDownKeys({ type, upper, local });
    this.tightenTree({ tree: tree.left, upper: left, rejectedBy, reduced });
    this.tightenTree({ tree: tree.right, upper: right, rejectedBy, reduced });
  }

  private isEveryRowKept({ query }: ExpressionScope): boolean {
    const [from, ...more] = query.fromClause ?? [];

    const plain =
      Object.keys(query).every((key) => PLAIN_SELECT_KEYS.has(key)) && more.length === 0;

    const values = (query.targetList ?? []).map(getValueKind);
    const [fromKind] = ast.getEntry(from);
    return plain && fromKind === "RangeVar" && values.every((kind) => KEPT_VALUES.has(kind));
  }

  private findLocalSlot(scope: ExpressionScope, node: Node | undefined): Slot | null {
    const located = scopes.findLocated(scope, ast.unwrap(node, "ColumnRef"));
    return located?.scope !== scope || located.slot === "row" ? null : located.slot;
  }

  private resolveTarget(target: Slot["target"] | undefined, everyRow: boolean): Slot["target"] {
    const body = target?.entry.body;

    if (body === null || body === undefined) {
      return target ?? null;
    }

    const source = target?.column.source;

    const isRead = body.kind === "select";

    if (source?.kind !== "expression" || !isRead || (everyRow && !this.isEveryRowKept(body))) {
      return null;
    }

    return this.resolveTarget(this.findLocalSlot(body, source.node)?.target, everyRow);
  }

  private findTableColumn(target: Slot["target"] | undefined): StoredColumn | null {
    const source = target?.column.source;
    return source?.kind === "stored" && TABLE_KINDS.has(source.relation.kind) ? source : null;
  }

  private listKeyCandidates(scope: ExpressionScope, tree: JoinNode): readonly KeyPair[] {
    const [using, ...more] = ast.listNames(tree.join.usingClause);
    const named = tree.sides.map((side) => side.slots.find((slot) => slot.name === using));

    if (using !== undefined) {
      return more.length === 0 ? [named] : [];
    }

    const equality = ast.unwrap(tree.quals, "A_Expr");

    if (equality?.kind !== "AEXPR_OP" || ast.getOperatorName(equality) !== "=") {
      return [];
    }

    const sides = [equality.lexpr, equality.rexpr].map((side) => this.findLocalSlot(scope, side));

    return [sides, [...sides].reverse()];
  }

  private isSameRow(left: StoredColumn, right: StoredColumn): boolean {
    return left.column === right.column && (right.inherited || !left.inherited);
  }

  private isReferencedRow(left: StoredColumn, right: StoredColumn): boolean {
    const scanned = right.inherited || right.relation.kind === "table";

    return (
      scanned &&
      left.relation.foreignKeys.some((key) => {
        return (
          key.column === left.column.number &&
          key.references === right.relation.oid &&
          key.referencedColumn === right.column.number
        );
      })
    );
  }

  private isAlwaysMatching({ scope, tree, pair }: IsAlwaysMatchingOptions) {
    const [leftSlot, rightSlot] = pair;
    const [, rightSide] = tree.sides;
    const left = this.findTableColumn(this.resolveTarget(leftSlot?.target, false));
    const right = this.findTableColumn(this.resolveTarget(rightSlot?.target, true));

    if (!leftSlot || left === null || right === null) {
      return false;
    }

    return (
      (this.isSameRow(left, right) || this.isReferencedRow(left, right)) &&
      rightSide?.entry === rightSlot?.target?.entry &&
      scopes.resolveSlotNullability(scope, leftSlot)?.kind === "nonnull"
    );
  }

  private isEveryRowMatched(scope: ExpressionScope, tree: JoinNode): boolean {
    const [joinedKind] = ast.getEntry(tree.join.rarg);

    if (joinedKind === "RangeSubselect") {
      const [, joined] = tree.sides;
      const body = joined?.entry?.body;
      return isTrue(tree.quals) && !!body && aggregates.hasExactlyOneRow(body);
    }

    if (joinedKind !== "RangeVar" || !this.isBuiltinMatch(scope, tree)) {
      return false;
    }

    return this.listKeyCandidates(scope, tree).some((pair) => {
      return this.isAlwaysMatching({ scope, tree, pair });
    });
  }

  private isBuiltinMatch(scope: ExpressionScope, tree: JoinNode): boolean {
    const equality = ast.unwrap(tree.quals, "A_Expr");

    if (equality !== undefined) {
      return scope.builtins.isBuiltinOperation(scope, equality);
    }

    return ast.listNames(tree.join.usingClause).every((name) => {
      const keys = tree.sides.map((side) => side.slots.find((slot) => slot.name === name));
      return scope.builtins.isBuiltinEquality(keys.map((key) => this.findKeyType(scope, key)));
    });
  }

  private findKeyType({ catalog }: ExpressionScope, key: Slot | undefined) {
    const column = key?.target?.column;
    return (column && scopes.findColumnType(catalog, column)) ?? null;
  }

  private resolveMergedNames(
    join: JoinExpr,
    sides: readonly NamespaceItem[],
  ): readonly string[] | null {
    const using = ast.listNames(join.usingClause);

    if (join.isNatural !== true) {
      return using.filter((name) => name !== undefined);
    }

    const slots = sides.flatMap((side) => side.slots);

    if (sides.some((side) => !side.complete) || slots.some((slot) => slot.name === null)) {
      return null;
    }

    const [left, right] = sides.map((side) => side.slots.map((slot) => slot.name ?? ""));
    return left.filter((name) => right.includes(name));
  }

  private buildMatchedTarget({ strict, type, found }: BuildMatchedTargetOptions) {
    const [left, right] = found;
    const [key] = left;
    const target = left.length === 1 && right.length === 1 ? key.target : null;

    if (type !== INNER || !strict || target === null) {
      return null;
    }

    return { ...target, column: { ...target.column, origin: null, stored: null, source: MATCHED } };
  }

  private resolvePresentNullability({ scope, slot, joins }: ResolvePresentNullabilityOptions) {
    return scopes.resolveSlotNullability(this.keepMatchedRows(scope, joins), slot)?.kind;
  }

  private buildFullMergedTarget({ level, tree, keys }: BuildFullMergedTargetOptions) {
    const [first] = keys;
    const target = first?.target;
    const leaves = tree.left.kind === "leaf" && tree.right.kind === "leaf";
    const nullings = keys.flatMap((key) => key.target?.entry.nulledBy ?? []);

    const present = keys.map((key) => {
      return this.resolvePresentNullability({
        scope: level,
        slot: key,
        joins: nullings.map((n) => n.join),
      });
    });

    if (!leaves || !target || present.some((kind) => kind !== "nonnull")) {
      return null;
    }

    const nulledBy = target.entry.nulledBy.filter(({ join }) => join !== tree.join);
    const entry = { ...target.entry, id: `${target.entry.id}+`, nulledBy };
    return { entry, column: { ...target.column, origin: null, stored: null, source: MATCHED } };
  }

  private buildMergedSlot({ level, tree, name }: BuildMergedSlotOptions): Slot {
    const found = tree.sides.map((side) => side.slots.filter((slot) => slot.name === name));

    const types = found.map(([key, ...others]) => {
      return others.length === 0 ? this.findKeyType(level, key) : null;
    });

    const [leftType, rightType] = types;
    const exact = leftType !== null && leftType.oid === rightType?.oid;
    const strict = level.builtins.isBuiltinEquality(types);
    const keys = found.map(([first]) => first);
    const [leftKey, rightKey] = keys;

    if (exact && tree.type === FULL) {
      return { name, target: this.buildFullMergedTarget({ level, tree, keys }) };
    }

    if (!exact) {
      return { name, target: this.buildMatchedTarget({ strict, type: tree.type, found }) };
    }

    const preserved = tree.type === RIGHT ? rightKey : leftKey;
    return { name, target: preserved.target ?? null };
  }
}

function isTrue(condition: Node | undefined): boolean {
  return ast.unwrap(condition, "A_Const")?.boolval?.boolval === true;
}

export const joins = new JoinNullingResolver();

const INNER = "JOIN_INNER";
const LEFT = "JOIN_LEFT";
const RIGHT = "JOIN_RIGHT";
const FULL = "JOIN_FULL";

const NULLED_SIDES: Readonly<Record<string, readonly JoinSide[]>> = {
  [LEFT]: ["right"],
  [RIGHT]: ["left"],
  [FULL]: ["left", "right"],
};

const REDUCED: Readonly<Record<string, (left: boolean, right: boolean) => string>> = {
  [LEFT]: (_, right) => (right ? INNER : LEFT),
  [RIGHT]: (left) => (left ? INNER : RIGHT),
  [FULL]: (left, right) => {
    if (left) {
      return right ? INNER : LEFT;
    }

    return right ? RIGHT : FULL;
  },
};

const TABLE_KINDS = new Set(["table", "partitioned"]);
const PLAIN_SELECT_KEYS = new Set(["targetList", "fromClause", "limitOption", "op"]);
const KEPT_VALUES = new Set(["ColumnRef", "A_Const"]);

function getValueKind(target: Node) {
  const [kind] = ast.getEntry(ast.unwrap(target, "ResTarget")?.val);
  return kind ?? "";
}

const MATCHED = {
  kind: "known",
  nullability: buildNonnull("matched-join-key-never-null"),
} as const;
