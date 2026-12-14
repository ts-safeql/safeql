import type { Node } from "@pgsql/types";
import { expressionNullability } from "./expr";
import { type ColumnSource, type ExpressionScope, type DerivedNullability, scopes } from "./scope";
import { scopeBuilder } from "./relations";
import { type Nullability, UNPROVEN } from "./rules";

export type DerivedSource = {
  readonly kind: "expression";
  readonly scope: ExpressionScope;
  readonly node: Node | undefined;
};

export class DerivedNullabilityResolver implements DerivedNullability {
  private readonly known = new WeakMap<DerivedSource, Nullability>();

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
    return source?.kind === "slot" ? scopes.resolveSlotNullability(scope, source.slot) : null;
  }

  private buildNullability(source: DerivedSource): Nullability {
    switch (source.kind) {
      case "expression":
        return resolveNodeNullability(source.scope, source.node);
    }
  }
}

function resolveNodeNullability(scope: ExpressionScope, node: Node | undefined): Nullability {
  const options = { scope, expression: node, describedAsColumn: false };
  return expressionNullability.resolveExpressionNullability(options) ?? UNPROVEN;
}
