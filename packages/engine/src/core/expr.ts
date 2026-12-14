import { type ExpressionScope, scopes } from "./scope";
import type { ColumnRef, Node, ParseResult } from "@pgsql/types";
import { ast, type NodeHandlers, type Query } from "./ast";
import {
  type BuiltinCall,
  type NullClass,
  expressionClasses,
  type Nullability,
  UNPROVEN,
  buildCitedNonnull,
  listBuiltins,
  buildNullable,
} from "./rules";
import type { SqlType } from "../render/render";

type NodeRules = NodeHandlers<ExpressionScope, Nullability>;

type BuildProof = (used: readonly Nullability[]) => Nullability;

interface MergeNullabilityOptions {
  readonly nullClass: NullClass;
  readonly rule: string;
  readonly inputs: readonly Nullability[];
  readonly builtins?: readonly BuiltinCall[];
}

interface ApplyCitedRuleOptions {
  readonly rule: string;
  readonly inputs: readonly Nullability[];
  readonly builtins: readonly BuiltinCall[];
}

interface ResolveExpressionNullabilityOptions {
  readonly scope: ExpressionScope;
  readonly expression: Node | undefined;
  readonly describedAsColumn: boolean;
}

export function listTargetExpressions(body: Query): readonly (Node | undefined)[] {
  if (ast.isSetOperation(body)) {
    return [];
  }

  const values = (ast.getTargetList(body) ?? []).map((target) => {
    return ast.unwrap(target, "ResTarget")?.val;
  });

  const firstStar = values.findIndex((value) => ast.hasStar(ast.unwrap(value, "ColumnRef")));
  return firstStar === -1 ? values : values.slice(0, firstStar);
}

export function hasNullingClause(tree: ParseResult): boolean {
  return (
    ast.hasNode(tree, "GroupingSet") ||
    ast.collectNodes(tree, "JoinExpr").some((join) => join.jointype !== "JOIN_INNER")
  );
}

class ExpressionNullabilityResolver {
  private readonly rules: NodeRules = this.buildNodeRules();

  mergeNullability({ nullClass, rule, inputs, builtins = [] }: MergeNullabilityOptions) {
    const buildProof: BuildProof = (used) => {
      return buildCitedNonnull(rule, [...builtins, ...used.flatMap(listBuiltins)]);
    };

    switch (nullClass) {
      case "never-null":
        return buildProof([]);
      case "all-args":
        return this.mergeAllArgs(inputs, buildProof);
      case "first-arg":
        return inputs.length === 0
          ? buildNullable(rule)
          : this.mergeAllArgs(inputs.slice(0, 1), buildProof);
      case "any-arg": {
        const nonnull = inputs.filter((input) => input.kind === "nonnull");

        if (nonnull.length > 0) {
          return buildProof(nonnull);
        }

        return inputs.find((input) => input.kind === "assumed") ?? buildNullable(rule);
      }
      default:
        return buildNullable(rule);
    }
  }

  resolveNullability(scope: ExpressionScope, node: Node | undefined): Nullability {
    const grouped = scopes.findGroupingNull(scope, node);

    if (grouped !== null) {
      return grouped;
    }

    const rule = ast.findHandler(this.rules, node);

    if (rule === undefined) {
      return this.applyRule("unlisted-expression-can-be-null", []);
    }

    return rule(scope);
  }

  resolveExpressionNullability({
    scope,
    expression,
    describedAsColumn,
  }: ResolveExpressionNullabilityOptions): Nullability | null {
    const columnRef = ast.unwrap(expression, "ColumnRef");

    if (columnRef === undefined) {
      const isNulledColumnRef = (ref: ColumnRef) => {
        return (scopes.findLocated(scope, ref)?.item?.entry?.nulledBy.length ?? 0) > 0;
      };

      const settledByCatalog =
        describedAsColumn && !ast.collectNodes(expression, "ColumnRef").some(isNulledColumnRef);

      if (expression === undefined || settledByCatalog) {
        return null;
      }

      return this.resolveNullability(scope, expression);
    }

    const reference = scopes.resolveReference(scope, columnRef);
    return reference.kind === "column" ? reference.nullability : null;
  }

  private mergeAllArgs(inputs: readonly Nullability[], buildProof: BuildProof): Nullability {
    const missing = inputs.find((input) => input.kind === "nullable");

    if (missing !== undefined) {
      return missing;
    }

    return inputs.find((input) => input.kind === "assumed") ?? buildProof(inputs);
  }

  private applyRule(rule: string, inputs: readonly Nullability[]): Nullability {
    return this.applyCitedRule({ rule, inputs, builtins: [] });
  }

  private applyCitedRule({ rule, inputs, builtins }: ApplyCitedRuleOptions): Nullability {
    return this.mergeNullability({
      nullClass: expressionClasses.get(rule) ?? "maybe-null",
      rule,
      inputs,
      builtins,
    });
  }

  private buildNodeRules(): NodeRules {
    return {
      A_Const: (_, body) => {
        const isNull = body.isnull === true;
        return this.applyRule(isNull ? "null-constant-is-null" : "constant-never-null", []);
      },
      ColumnRef: (scope, body) => {
        const reference = scopes.resolveReference(scope, body);
        return reference.kind === "unresolved" ? UNPROVEN : reference.nullability;
      },
    };
  }
}

export const expressionNullability = new ExpressionNullabilityResolver();

export interface TypedExpression {
  readonly type: SqlType;
  readonly nullability: Nullability;
}
