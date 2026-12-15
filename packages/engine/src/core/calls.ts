import type { A_Expr, FuncCall, Node } from "@pgsql/types";
import { ast } from "./ast";
import { isArrayType, type CatalogType } from "./catalog";
import { type FunctionRule, functionRules, operatorRules } from "./rules";
import { type ArgType, type ExpressionScope, scopes } from "./scope";

interface ResolveArgTypesOptions {
  readonly scope: ExpressionScope;
  readonly name: string;
  readonly args: readonly Node[];
}

interface FindFunctionRuleOptions {
  readonly scope: ExpressionScope;
  readonly name: string;
  readonly call: FuncCall;
}

interface ListUnexcludedRulesOptions {
  readonly scope: ExpressionScope;
  readonly name: string;
  readonly call: FuncCall;
  readonly rules: readonly FunctionRule[];
}

class CallRuleResolver {
  isColumnProjection(scope: ExpressionScope, call: FuncCall): boolean {
    const args = call.args ?? [];
    const [first] = args;
    const name = ast.getCalleeName(call) ?? "";
    return args.length === 1 && !WHOLE_ROW_FUNCTIONS.has(name) && this.isRowValue(scope, first);
  }

  resolvePlainFunctionRule(scope: ExpressionScope, call: FuncCall): FunctionRule | string {
    const functionName = ast.getBuiltinName(call.funcname);
    const special = ast.hasAggregateSyntax(call) || call.func_variadic !== undefined;

    if (functionName === null || special) {
      return "unlisted-function-can-be-null";
    }

    if (this.isColumnProjection(scope, call)) {
      return "column-projection-can-be-null";
    }

    return (
      this.findFunctionRule({ scope, name: functionName, call }) ?? "unlisted-function-can-be-null"
    );
  }

  findOperatorRule(scope: ExpressionScope, expression: A_Expr) {
    const name = ast.getOperatorName(expression);

    const types = ast
      .listOperands(expression)
      .map((operand) => scopes.resolveArgType(scope, operand));

    const arrays = types.filter(
      (type) => typeof type === "object" && type !== null && isArrayType(type),
    );

    const canFit = (allowed: readonly string[]) => {
      if (allowed.includes("anyarray")) {
        return arrays.length > 0;
      }

      return types.every((type) => allowed.some((parameter) => this.canAcceptArg(parameter, type)));
    };

    return operatorRules.find(({ names, operandTypes }) => {
      return (
        name !== null &&
        names.includes(name) &&
        (operandTypes === undefined || canFit(operandTypes))
      );
    });
  }

  private canAcceptArg(parameter: string, arg: ArgType): boolean {
    if (arg === "unknown-literal") {
      return POLYMORPHIC_KIND[parameter] === undefined;
    }

    if (arg === null) {
      return false;
    }

    return POLYMORPHIC_KIND[parameter]?.(arg) ?? arg.name === parameter;
  }

  private resolveBaseType(scope: ExpressionScope, type: ArgType): ArgType {
    if (typeof type !== "object" || type?.kind !== "domain") {
      return type;
    }

    return this.resolveBaseType(scope, scope.snapshot.types.get(type.domainBase) ?? null);
  }

  private resolveArgTypes({ scope, name, args }: ResolveArgTypesOptions) {
    const types = args.map((arg) => scopes.resolveArgType(scope, arg));
    const castable = scope.catalog.isTypeName(name);
    return castable ? types : types.map((type) => this.resolveBaseType(scope, type));
  }

  private findFunctionRule({ scope, name, call }: FindFunctionRuleOptions) {
    const types = this.resolveArgTypes({ scope, name, args: call.args ?? [] });

    const canFit = (signature: readonly string[]) => {
      return (
        signature.length === types.length &&
        signature.every((parameter, index) => this.canAcceptArg(parameter, types[index]))
      );
    };

    const named = functionRules.filter((rule) => rule.name === name);

    const specific = named.filter(
      ({ argTypes }) => argTypes !== "every-overload" && argTypes.some(canFit),
    );

    const everyOverload = named.filter((rule) => rule.argTypes === "every-overload");

    const fallback =
      everyOverload.length > 0
        ? everyOverload
        : this.listUnexcludedRules({ scope, name, call, rules: named });

    const matching = specific.length > 0 ? specific : fallback;
    const classes = new Set(matching.map((rule) => rule.result));
    const [first] = matching;
    return classes.size === 1 && scope.builtins.isBuiltinCall(scope, call) ? first : null;
  }

  private listUnexcludedRules({ scope, name, call, rules }: ListUnexcludedRulesOptions) {
    if (scope.catalog.isTypeName(name)) {
      return [];
    }

    const types = (call.args ?? []).map((arg) => {
      return this.resolveBaseType(scope, scope.builtins.resolveType(scope, arg));
    });

    const isExcluded = (signature: readonly string[]) => {
      return signature.some((parameter, index) => {
        const type = types[index];
        const accepts = POLYMORPHIC_KIND[parameter];
        return accepts !== undefined && typeof type === "object" && type !== null && !accepts(type);
      });
    };

    const unexcluded = rules.filter(({ argTypes }) => {
      return argTypes !== "every-overload" && !argTypes.every(isExcluded);
    });

    return unexcluded.length < rules.length ? unexcluded : [];
  }

  private isRowValue(scope: ExpressionScope, node: Node | undefined): boolean {
    if (ast.unwrap(node, "RowExpr") !== undefined) {
      return true;
    }

    const reference = scopes.resolveReference(scope, ast.unwrap(node, "ColumnRef"));

    if (reference.kind === "row") {
      return true;
    }

    return reference.kind === "column" && reference.type?.kind === "composite";
  }
}

export const callRules = new CallRuleResolver();

const POLYMORPHIC_KIND: Readonly<Record<string, (type: CatalogType) => boolean>> = {
  anyrange: (type) => type.kind === "range",
  anymultirange: (type) => type.kind === "multirange",
  anyarray: isArrayType,
};

const WHOLE_ROW_FUNCTIONS: ReadonlySet<string> = new Set([
  "any_out",
  "any_value",
  "anycompatible_out",
  "anycompatiblenonarray_out",
  "anyelement_out",
  "anynonarray_out",
  "array_agg",
  "concat",
  "count",
  "cume_dist",
  "dense_rank",
  "first_value",
  "hash_record",
  "json_agg",
  "json_agg_strict",
  "json_build_array",
  "json_build_object",
  "jsonb_agg",
  "jsonb_agg_strict",
  "jsonb_build_array",
  "jsonb_build_object",
  "lag",
  "last_value",
  "lead",
  "mode",
  "num_nonnulls",
  "num_nulls",
  "percent_rank",
  "pg_collation_for",
  "pg_column_compression",
  "pg_column_size",
  "pg_typeof",
  "quote_literal",
  "quote_nullable",
  "rank",
  "record_out",
  "record_send",
  "row_to_json",
  "to_json",
  "to_jsonb",
]);
