import { SET_RETURNING, aggregateRules, functionRules, type Nullability } from "./rules";
import type { FuncCall, Node } from "@pgsql/types";
import { type ExpressionScope, scopes } from "./scope";
import { ast } from "./ast";
import { callRules } from "./calls";
import { expressionNullability } from "./expr";

class AggregateNullabilityResolver {
  findOrderedSetTypingArgs(call: FuncCall | undefined): readonly Node[] | null {
    if (call?.agg_within_group === undefined || this.findBuiltinAggregate(call) === undefined) {
      return null;
    }

    const typedByOrder = ["percentile_disc", "mode"].includes(this.getFunctionName(call));
    return typedByOrder ? this.listOrderedNodes(call) : [];
  }

  isAggregateOrWindowCall(call: FuncCall): boolean {
    return ast.hasAggregateSyntax(call) || this.findBuiltinAggregate(call) !== undefined;
  }

  resolveAggregatedElements(scope: ExpressionScope, call: FuncCall): Nullability | null {
    const [arg, ...rest] = call.args ?? [];

    if (
      this.findBuiltinAggregate(call)?.name !== "array_agg" ||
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

  listSetReturningCalls(node: object | undefined): readonly FuncCall[] {
    return ast.listEntries(node).flatMap(([key, value]) => {
      switch (key) {
        case "SubLink":
          return [];
        case "FuncCall": {
          const singleRow =
            this.isAggregateOrWindowCall(value) || SINGLE_ROW.has(this.getFunctionName(value));

          return singleRow ? this.listSetReturningCalls(value) : [value];
        }
        default:
          return this.listSetReturningCalls(value);
      }
    });
  }

  private getFunctionName(call: FuncCall): string {
    return ast.getBuiltinName(call.funcname) ?? "";
  }

  private findBuiltinAggregate(call: FuncCall) {
    const name = this.getFunctionName(call);
    const ordered = call.agg_within_group !== undefined;
    return ORDERED_SET.has(name) === ordered ? AGGREGATES.get(name) : undefined;
  }

  private listOrderedNodes(call: FuncCall): readonly Node[] {
    return ast.collectNodes(call.agg_order, "SortBy").flatMap((sort) => sort.node ?? []);
  }

  private toAggregateInput(scope: ExpressionScope, call: FuncCall): ExpressionScope {
    if (call.over !== undefined) {
      return scope.windowInput ?? scope;
    }

    return { ...scope, aggregateInputOf: scope.query };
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
