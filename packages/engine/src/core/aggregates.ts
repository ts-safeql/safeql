import { SET_RETURNING, aggregateRules, functionRules } from "./rules";
import type { FuncCall, Node } from "@pgsql/types";
import { ast } from "./ast";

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
