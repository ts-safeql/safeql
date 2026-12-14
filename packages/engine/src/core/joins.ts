import type { JoinExpr, Node } from "@pgsql/types";
import type { ExpressionScope } from "./scope";
import type { NamespaceItem, Slot } from "./relations";
import { buildNonnull, type BuiltinCall } from "./rules";
import { scopes } from "./scope";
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

type JoinDecision = Readonly<{ type: string; builtins: readonly BuiltinCall[] }>;
export type JoinTypes = ReadonlyMap<JoinKey, JoinDecision>;

export type JoinTree =
  | { readonly kind: "leaf"; readonly entries: readonly string[] }
  | {
      readonly kind: "join";
      readonly join: JoinExpr;
      readonly type: string;
      readonly quals: Node | undefined;
      readonly sides: readonly NamespaceItem[];
      readonly left: JoinTree;
      readonly right: JoinTree;
    };

type JoinNode = Extract<JoinTree, { readonly kind: "join" }>;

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
    const joinTypes = new Map([
      ...scope.joinTypes,
      ...joins.map((join) => [join, { type: INNER, builtins: [] }] as const),
    ]);

    return scopes.resolveSlotNullability({ ...scope, joinTypes }, slot)?.kind;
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
    const strict = !level.catalog.hasUserOperator("=");
    const found = tree.sides.map((side) => side.slots.filter((slot) => slot.name === name));

    const [leftType, rightType] = found.map((slots) => {
      const [only] = slots;
      const column = slots.length === 1 ? only.target?.column : undefined;
      return column && scopes.findColumnType(level.catalog, column)?.oid;
    });

    const exact = leftType !== undefined && leftType === rightType;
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

const MATCHED = {
  kind: "known",
  nullability: buildNonnull("matched-join-key-never-null"),
} as const;
