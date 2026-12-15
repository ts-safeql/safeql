import type { Node } from "@pgsql/types";
import {
  type TypedExpression,
  listTargetExpressions,
  constantLiterals,
  expressionNullability,
} from "./expr";
import { type ColumnSource, type ExpressionScope, type DerivedNullability, scopes } from "./scope";
import { scopeBuilder } from "./relations";
import { type NullClass, type Nullability, UNPROVEN } from "./rules";
import type { SqlType } from "../render/render";

export type DerivedSource =
  | {
      readonly kind: "expression";
      readonly scope: ExpressionScope;
      readonly node: Node | undefined;
    }
  | { readonly kind: "setop"; readonly scope: ExpressionScope; readonly index: number }
  | { readonly kind: "values"; readonly scope: ExpressionScope; readonly nodes: readonly Node[] }
  | {
      readonly kind: "recursive";
      readonly scope: ExpressionScope;
      readonly anchor: readonly (ColumnSource | null)[];
      readonly step: (bound: readonly Nullability[]) => readonly (ColumnSource | null)[];
      readonly index: number;
    };

interface ResolveSetOperationColumnOptions {
  readonly scope: ExpressionScope;
  readonly index: number;
  readonly type: SqlType;
}

interface ArmColumn {
  readonly nullability: Nullability;
  readonly literals: readonly SqlType[] | null;
}

export class DerivedNullabilityResolver implements DerivedNullability {
  private readonly known = new WeakMap<DerivedSource, Nullability>();
  private readonly solved = new WeakMap<object, readonly Nullability[]>();

  resolve(source: DerivedSource): Nullability {
    const found = this.known.get(source) ?? this.buildNullability(source);
    this.known.set(source, found);
    return found;
  }

  listOutputSources(scope: ExpressionScope): readonly (ColumnSource | null)[] {
    const output = scopeBuilder.buildOutputColumns(scope);
    return output.complete ? output.columns.map((found) => found.source) : [];
  }

  resolveOutputNullability(scope: ExpressionScope, source: ColumnSource | null) {
    if (source?.kind === "values") {
      return scope.derived.resolve(source);
    }

    return source?.kind === "slot" ? scopes.resolveSlotNullability(scope, source.slot) : null;
  }

  resolveSetOperationColumn({
    scope,
    index,
    type,
  }: ResolveSetOperationColumnOptions): TypedExpression | null {
    if (NULL_CLASS[String(scope.query.op)] === undefined) {
      return null;
    }

    const { nullability, literals } = this.resolveArmColumn({ scope, index, type });

    if (literals === null || literals.length === 0) {
      return { type, nullability };
    }

    const [only] = literals;
    const members = literals.length === 1 ? only : { kind: "union" as const, members: literals };

    return { type: members, nullability };
  }

  private buildNullability(source: DerivedSource): Nullability {
    switch (source.kind) {
      case "expression":
        return resolveNodeNullability(source.scope, source.node);
      case "setop":
        return (
          this.resolveSetOperationColumn({ ...source, type: UNTYPED })?.nullability ?? UNPROVEN
        );
      case "values":
        return expressionNullability.mergeNullability({
          nullClass: "all-args",
          rule: "values-nonnull-with-nonnull-rows",
          inputs: source.nodes.map((node) => resolveNodeNullability(source.scope, node)),
        });
      case "recursive":
        return this.resolveRecursive(source);
    }
  }

  private resolveRecursive(source: Extract<DerivedSource, { kind: "recursive" }>) {
    const resolveAll = (sources: readonly (ColumnSource | null)[]) => {
      return sources.map((found) => scopes.resolveSourceNullability(source.scope, found));
    };

    const solution =
      this.solved.get(source.anchor) ??
      resolveRecursiveColumns(resolveAll(source.anchor), (bound) => {
        return resolveAll(source.step(bound));
      });

    this.solved.set(source.anchor, solution);
    return solution[source.index] ?? UNPROVEN;
  }

  private resolveArmColumn({ scope, index, type }: ResolveSetOperationColumnOptions): ArmColumn {
    const nullClass = NULL_CLASS[String(scope.query.op)];

    if (nullClass === undefined) {
      return this.resolveLeafColumn({ scope, index, type });
    }

    const arms = (["larg", "rarg"] as const).map((key) => {
      const arm = scopes.findArmScope(scope, key);
      return arm === undefined ? UNKNOWN_ARM : this.resolveArmColumn({ scope: arm, index, type });
    });

    const literals = arms.map((arm) => arm.literals);

    const nullability = expressionNullability.mergeNullability({
      nullClass,
      rule: "set-operation-nonnull-with-nonnull-arms",
      inputs: arms.map((arm) => arm.nullability),
    });

    if (!literals.every((list) => list !== null)) {
      return { nullability, literals: null };
    }

    return { nullability, literals: filterDistinctLiterals(literals.flat()) };
  }

  private resolveLeafColumn({ scope: arm, index, type }: ResolveSetOperationColumnOptions) {
    const expression = listTargetExpressions(arm.query)[index];
    const constant = constantLiterals.resolveTypedConstant(expression, type);

    if (constant !== null) {
      const nullability = scopes.findGroupingNull(arm, expression) ?? constant.nullability;
      return { nullability, literals: collectLiterals(expression, constant) };
    }

    const source = this.listOutputSources(arm)[index];

    const nullability =
      source === undefined
        ? resolveNodeNullability(arm, expression)
        : scopes.resolveSourceNullability(arm, source);

    return { ...UNKNOWN_ARM, nullability };
  }
}

const UNTYPED: SqlType = { kind: "unknown", oid: null };

const NULL_CLASS: Readonly<Record<string, NullClass>> = {
  SETOP_UNION: "all-args",
  SETOP_INTERSECT: "any-arg",
  SETOP_EXCEPT: "first-arg",
};

const UNKNOWN_ARM: ArmColumn = { nullability: UNPROVEN, literals: null };

function resolveRecursiveColumns(
  bound: readonly Nullability[],
  recursiveArm: (bound: readonly Nullability[]) => readonly Nullability[],
): readonly Nullability[] {
  const step = recursiveArm(bound);

  const next = bound.map((nullability, index) => {
    return expressionNullability.mergeNullability({
      nullClass: "all-args",
      rule: "recursive-nonnull-with-nonnull-iterations",
      inputs: [nullability, step[index] ?? UNPROVEN],
    });
  });

  const isSettled = next.every((nullability, index) => nullability.kind === bound[index]?.kind);
  return isSettled ? next : resolveRecursiveColumns(next, recursiveArm);
}

function resolveNodeNullability(scope: ExpressionScope, node: Node | undefined): Nullability {
  const options = { scope, expression: node, describedAsColumn: false };
  return expressionNullability.resolveExpressionNullability(options) ?? UNPROVEN;
}

function collectLiterals(
  expression: Node | undefined,
  { type }: TypedExpression,
): readonly SqlType[] | null {
  switch (type.kind) {
    case "literal":
      return [type];
    case "union":
      return type.members;
    default: {
      const allNull = constantLiterals
        .collectConstants(expression)
        ?.every((constant) => constant.kind === "null");

      return allNull ? [] : null;
    }
  }
}

function filterDistinctLiterals(literals: readonly SqlType[]): readonly SqlType[] {
  const valueOf = (type: SqlType) => (type.kind === "literal" ? type.value : null);

  return literals.filter(
    (type, index) => literals.findIndex((other) => valueOf(other) === valueOf(type)) === index,
  );
}
