import type { A_Expr, CaseExpr, CaseWhen, FuncCall, Node, SubLink } from "@pgsql/types";
import { ast } from "./ast";
import { scopeBuilder } from "./relations";
import { isArrayType } from "./catalog";
import {
  type FunctionRule,
  functionRules,
  NONNULL_EXTENSION_FUNCTIONS,
  type OperatorRule,
  operatorRules,
  type RejectedKey,
  type BuiltinCall,
} from "./rules";
import { type ExpressionScope, scopes } from "./scope";

interface FindFunctionRuleOptions {
  readonly scope: ExpressionScope;
  readonly name: string;
  readonly call: FuncCall;
}

interface ListOperationRejectedOptions {
  readonly scope: ExpressionScope;
  readonly condition: Node | undefined;
  readonly negated: boolean;
}

class CallRuleResolver {
  isColumnProjection(scope: ExpressionScope, call: FuncCall): boolean {
    const args = call.args ?? [];
    const [first] = args;
    const name = ast.getCalleeName(call) ?? "";

    return (
      args.length === 1 &&
      !WHOLE_ROW_FUNCTIONS.has(name) &&
      this.isRowValue(scope, first) &&
      scope.builtins.isBuiltinCall(scope, call)
    );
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

  isNonnullExtensionCall(scope: ExpressionScope, call: FuncCall): boolean {
    const names = ast.listNames(call.funcname);
    const extension = NONNULL_EXTENSION_FUNCTIONS.get(names.at(-1) ?? "");
    return (
      extension !== undefined &&
      (call.args ?? []).length === 0 &&
      scope.builtins.findOnlyExtension(names) === extension
    );
  }

  findArrayConcatCall(scope: ExpressionScope, expression: A_Expr): FuncCall | undefined {
    const { lexpr, rexpr } = expression;

    const typed = [lexpr, rexpr].every((side) => {
      return isArrayArgument(scope, side) || scope.builtins.resolveType(scope, side) !== null;
    });

    if (!typed || !this.isArrayConcat(scope, expression)) {
      return undefined;
    }

    const [left, right] = [lexpr, rexpr].map((side) => {
      return (
        isArrayArgument(scope, side) || scopes.resolveArgType(scope, side) === "unknown-literal"
      );
    });

    if (left && right) {
      return buildArrayCall(expression, "array_cat");
    }

    return buildArrayCall(expression, left ? "array_append" : "array_prepend");
  }

  findArrayConcatRule(scope: ExpressionScope, expression: A_Expr): FunctionRule | undefined {
    if (!this.isArrayConcat(scope, expression)) {
      return undefined;
    }

    const call =
      this.findArrayConcatCall(scope, expression) ?? buildArrayCall(expression, "array_cat");

    const name = ast.getBuiltinName(call.funcname) ?? "";
    return this.findFunctionRule({ scope, name, call }) ?? undefined;
  }

  findOperatorRule(scope: ExpressionScope, expression: A_Expr): OperatorRule | undefined {
    const name = ast.getOperatorName(expression) ?? "";

    const canApply = ({ operandTypes, result }: OperatorRule) => {
      if (operandTypes === undefined) {
        return true;
      }

      const signatures = scope.builtins.listOperatorSignatures(scope, expression);

      const listed = signatures.filter((types) => {
        return types.every((type) => operandTypes.includes(type));
      });

      return listed.length > 0 && (result === "maybe-null" || listed.length === signatures.length);
    };

    return operatorRules.find((rule) => rule.names.includes(name) && canApply(rule));
  }

  listNullRejected(scope: ExpressionScope, condition: Node | undefined): readonly RejectedKey[] {
    const bool = ast.unwrap(condition, "BoolExpr");

    if (bool?.boolop === "AND_EXPR") {
      return (bool.args ?? []).flatMap((arg) => this.listNullRejected(scope, arg));
    }

    if (bool?.boolop === "OR_EXPR") {
      return listSharedKeys((bool.args ?? []).map((arg) => this.listNullRejected(scope, arg)));
    }

    if (bool?.boolop === "NOT_EXPR") {
      return (bool.args ?? []).flatMap((arg) => this.listNegatedRejected(scope, arg));
    }

    const sublink = ast.unwrap(condition, "SubLink");

    if (sublink?.subLinkType === "EXISTS_SUBLINK") {
      return this.listExistsRejected(scope, sublink);
    }

    if (sublink?.subLinkType === "ANY_SUBLINK") {
      return this.listAnyRejected(scope, sublink);
    }

    const test = ast.findNullTest(condition);

    if (test?.nulltesttype === "IS_NOT_NULL") {
      return this.listStrictKeys(scope, test.arg);
    }

    return this.listOperationRejected({ scope, condition, negated: false });
  }

  listCaseResults(scope: ExpressionScope, caseExpr: CaseExpr) {
    const failed: RejectedKey[] = [];
    const ungroupedFailed: string[] = [];
    const windowInput = scope.windowInput ?? scope;

    const arms = (caseExpr.args ?? []).map((arm) => {
      const when = ast.unwrap(arm, "CaseWhen");
      const condition = toCaseCondition(caseExpr.arg, when);

      const narrowed = scopes.addNarrowedKeys({
        scope,
        keys: [...failed, ...this.listNullRejected(scope, condition)],
        by: "case-when",
      });

      const at = scopes.addGroupedKeys({
        scope: narrowed,
        keys: [...ungroupedFailed, ...this.listGroupedKeys(scope, condition)],
      });

      failed.push(...this.listFailedNullTests(scope, condition));
      ungroupedFailed.push(...this.listFailedUngroupedTests(scope, condition));
      return [{ ...at, windowInput }, when?.result] as const;
    });

    const otherwise = scopes.addGroupedKeys({
      scope: scopes.addNarrowedKeys({ scope, keys: failed, by: "case-when" }),
      keys: ungroupedFailed,
    });

    return [...arms, [{ ...otherwise, windowInput }, caseExpr.defresult] as const];
  }

  listNotNullTested(scope: ExpressionScope, condition: Node): readonly RejectedKey[] {
    const bool = ast.unwrap(condition, "BoolExpr");

    if (bool?.boolop === "AND_EXPR") {
      return (bool.args ?? []).flatMap((arg) => this.listNotNullTested(scope, arg));
    }

    if (bool?.boolop === "NOT_EXPR") {
      return (bool.args ?? []).flatMap((arg) => this.listFailedNullTests(scope, arg));
    }

    const test = ast.findNullTest(condition);

    if (test?.nulltesttype !== "IS_NOT_NULL") {
      return [];
    }

    return this.listStrictKeys(scope, test.arg);
  }

  private isArrayConcat(scope: ExpressionScope, expression: A_Expr): boolean {
    const { lexpr, rexpr } = expression;

    return (
      ast.getOperatorName(expression) === "||" &&
      [lexpr, rexpr].some((side) => isArrayArgument(scope, side)) &&
      scope.builtins.isBuiltinOperation(scope, expression)
    );
  }

  private findFunctionRule({ scope, name, call }: FindFunctionRuleOptions) {
    const named = functionRules.filter((rule) => rule.name === name);

    const [first] = call.args ?? [];
    const field = ast.getStringConstant(first);

    const everyOverload = named.filter((rule) => rule.argTypes === "every-overload");

    const signature =
      everyOverload.length < named.length
        ? scope.builtins.findCalledSignature(scope, call)?.join()
        : undefined;

    const specific = named.filter(({ argTypes, fields }) => {
      return (
        argTypes !== "every-overload" &&
        argTypes.some((types) => types.join() === signature) &&
        (fields === undefined || (field !== null && fields.includes(field.toLowerCase())))
      );
    });

    const matching = specific.length > 0 ? specific : everyOverload;
    const classes = new Set(matching.map((rule) => rule.result));
    const [matched] = matching;
    return classes.size === 1 && scope.builtins.isBuiltinCall(scope, call) ? matched : null;
  }

  private isRowEquality(expression: A_Expr): boolean {
    const sides = [expression.lexpr, expression.rexpr].map((side) => {
      return ast.unwrap(side, "RowExpr")?.args?.length ?? 0;
    });

    const [left, right] = sides;

    return (
      expression.kind === "AEXPR_OP" &&
      ast.getOperatorName(expression) === "=" &&
      left > 0 &&
      left === right
    );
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

  private listStrictKeys(scope: ExpressionScope, node: Node | undefined): readonly RejectedKey[] {
    const own = scopes.toExpressionKey(scope, node);
    const inputs = this.listStrictInputs(scope, node);
    return own === null ? inputs : [own, ...inputs];
  }

  private listStrictInputs(scope: ExpressionScope, node: Node | undefined): readonly RejectedKey[] {
    const [kind, body] = ast.getEntry(node);

    switch (kind) {
      case "CollateClause":
        return this.listStrictKeys(scope, body.arg);
      case "TypeCast":
        return scope.builtins.isBuiltinCast(scope, body)
          ? addBuiltins(
              this.listStrictKeys(scope, body.arg),
              scope.builtins.listCastBuiltins(scope, body),
            )
          : [];
      case "FuncCall": {
        const cast = scope.builtins.findFunctionCast(scope, body);

        if (cast !== null) {
          return this.listStrictInputs(scope, { TypeCast: cast });
        }

        const rule = this.resolvePlainFunctionRule(scope, body);

        if (typeof rule === "string" || !rule.strict) {
          return [];
        }

        const keys = (body.args ?? []).flatMap((arg) => this.listStrictKeys(scope, arg));
        return addBuiltins(keys, scope.builtins.listCallBuiltins(scope, body));
      }
      case "A_Expr":
        if (
          body.kind === "AEXPR_OP" &&
          this.findOperatorRule(scope, body)?.strict &&
          scope.builtins.isBuiltinOperation(scope, body)
        ) {
          const keys = ast.listOperands(body).flatMap((arg) => this.listStrictKeys(scope, arg));
          return addBuiltins(keys, scope.builtins.listOperationBuiltins(scope, body));
        }

        return [];
      default:
        return [];
    }
  }

  private listExistsRejected(scope: ExpressionScope, sublink: SubLink): readonly RejectedKey[] {
    const { select, inner } = scopeBuilder.getSubqueryTarget(scope, sublink);
    const grouped = select?.groupClause !== undefined || select?.havingClause !== undefined;
    const rest = { ...select, fromClause: undefined, whereClause: undefined };

    if (grouped || ast.hasNode(rest, "FuncCall")) {
      return [];
    }

    return inner().rejectedByWhere.filter(({ key }) => key.startsWith(`${scope.depth}:`));
  }

  private listAnyRejected(scope: ExpressionScope, sublink: SubLink): readonly RejectedKey[] {
    const { select, inner } = scopeBuilder.getSubqueryTarget(scope, sublink);
    const tested = ast.unwrap(sublink.testexpr, "RowExpr")?.args ?? [sublink.testexpr];
    const values = (select?.targetList ?? []).map((target) => ast.unwrap(target, "ResTarget")?.val);
    const isEquality = ["", "="].includes(ast.listNames(sublink.operName).join("."));

    if (!isEquality) {
      return [];
    }

    const valueScope = inner();

    const isStrict = tested.every((field, index) => {
      const types = [
        scope.builtins.resolveType(scope, field),
        scope.builtins.resolveType(valueScope, values[index]),
      ];

      return scope.builtins.isBuiltinEquality(types);
    });

    return isStrict ? tested.flatMap((field) => this.listStrictKeys(scope, field)) : [];
  }

  private listNegatedRejected(scope: ExpressionScope, condition: Node): readonly RejectedKey[] {
    const { boolop, args = [] } = ast.unwrap(condition, "BoolExpr") ?? {};

    switch (boolop) {
      case "AND_EXPR":
        return listSharedKeys(args.map((arg) => this.listNegatedRejected(scope, arg)));
      case "OR_EXPR":
        return args.flatMap((arg) => this.listNegatedRejected(scope, arg));
      case "NOT_EXPR":
        return args.flatMap((arg) => this.listNullRejected(scope, arg));
      default: {
        const test = ast.findNullTest(condition);

        return test?.nulltesttype === "IS_NULL"
          ? this.listStrictKeys(scope, test.arg)
          : this.listOperationRejected({ scope, condition, negated: true });
      }
    }
  }

  private listRowEqualityRejected(
    scope: ExpressionScope,
    expression: A_Expr,
  ): readonly RejectedKey[] {
    const [left, right] = [expression.lexpr, expression.rexpr].map((side) => {
      return ast.unwrap(side, "RowExpr")?.args ?? [];
    });

    return left.flatMap((field, index) => {
      const pair = { ...expression, lexpr: field, rexpr: right[index] };
      return this.listStrictKeys(scope, { A_Expr: pair });
    });
  }

  private listOperationRejected({
    scope,
    condition,
    negated,
  }: ListOperationRejectedOptions): readonly RejectedKey[] {
    if (!scope.builtins.isBuiltinCast(scope, { arg: condition, typeName: BOOLEAN })) {
      return [];
    }

    const expression = ast.unwrap(condition, "A_Expr");

    if (!negated && expression !== undefined && this.isRowEquality(expression)) {
      return this.listRowEqualityRejected(scope, expression);
    }

    const written = String(expression?.kind);
    const kind = negated ? (NEGATED_KINDS[written] ?? written) : written;
    const leftOnly = NULL_REJECTING_LEFT.has(kind);
    const everyOperand = NULL_REJECTING_EVERY_OPERAND.has(kind);

    if (expression === undefined || (!leftOnly && !everyOperand)) {
      return this.listStrictKeys(scope, condition);
    }

    if (!scope.builtins.isBuiltinOperation(scope, expression)) {
      return [];
    }

    const operands = leftOnly ? [expression.lexpr] : ast.listOperands(expression);
    const keys = operands.flatMap((operand) => this.listStrictKeys(scope, operand));
    return addBuiltins(keys, scope.builtins.listOperationBuiltins(scope, expression));
  }

  listFailedNullTests(scope: ExpressionScope, condition: Node | undefined): readonly RejectedKey[] {
    const bool = ast.unwrap(condition, "BoolExpr");

    if (bool?.boolop === "OR_EXPR") {
      return (bool.args ?? []).flatMap((arg) => this.listFailedNullTests(scope, arg));
    }

    if (bool?.boolop === "NOT_EXPR") {
      return (bool.args ?? []).flatMap((arg) => this.listNotNullTested(scope, arg));
    }

    const test = ast.findNullTest(condition);

    if (test?.nulltesttype !== "IS_NULL") {
      return [];
    }

    return this.listStrictKeys(scope, test.arg);
  }

  private listGroupedKeys(scope: ExpressionScope, condition: Node | undefined): readonly string[] {
    const bool = ast.unwrap(condition, "BoolExpr");

    if (bool?.boolop === "AND_EXPR") {
      return (bool.args ?? []).flatMap((arg) => this.listGroupedKeys(scope, arg));
    }

    const test = this.findGroupingTest(scope, condition);
    return test?.bits === 0 ? test.keys : [];
  }

  private listFailedUngroupedTests(
    scope: ExpressionScope,
    condition: Node | undefined,
  ): readonly string[] {
    const bool = ast.unwrap(condition, "BoolExpr");

    if (bool?.boolop === "OR_EXPR") {
      return (bool.args ?? []).flatMap((arg) => this.listFailedUngroupedTests(scope, arg));
    }

    const test = this.findGroupingTest(scope, condition);
    return test?.bits === 1 && test.keys.length === 1 ? test.keys : [];
  }

  private findGroupingTest(scope: ExpressionScope, condition: Node | undefined) {
    const expression = ast.unwrap(condition, "A_Expr");
    const grouping = ast.unwrap(expression?.lexpr, "GroupingFunc");
    const bits = ast.getIntegerConstant(expression?.rexpr);

    if (
      grouping === undefined ||
      bits === null ||
      expression?.kind !== "AEXPR_OP" ||
      ast.getOperatorName(expression) !== "=" ||
      !scope.builtins.isBuiltinOperation(scope, expression)
    ) {
      return null;
    }

    const references = (grouping.args ?? []).map((arg) => {
      return scopes.resolveReference(scope, ast.unwrap(arg, "ColumnRef"));
    });

    const keys = references.flatMap((reference) => {
      return reference.kind === "column" ? [reference.key] : [];
    });

    return keys.length === references.length ? { keys, bits } : null;
  }
}

export const callRules = new CallRuleResolver();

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

const NULL_REJECTING_LEFT = new Set([
  "AEXPR_IN",
  "AEXPR_LIKE",
  "AEXPR_ILIKE",
  "AEXPR_SIMILAR",
  "AEXPR_OP_ANY",
  "AEXPR_NOT_BETWEEN",
]);

const NULL_REJECTING_EVERY_OPERAND = new Set([
  "AEXPR_BETWEEN",
  "AEXPR_BETWEEN_SYM",
  "AEXPR_NOT_BETWEEN_SYM",
]);

function addBuiltins(
  keys: readonly RejectedKey[],
  builtins: readonly BuiltinCall[],
): RejectedKey[] {
  return keys.map(({ key, builtins: inner }) => ({ key, builtins: [...builtins, ...inner] }));
}

export function isArrayArgument(scope: ExpressionScope, node: Node | undefined): boolean {
  const type = scope.builtins.resolveType(scope, node);

  if (typeof type !== "object" || type?.kind !== "domain") {
    return isArrayValued(scope, node);
  }

  const base = scope.snapshot.types.get(scope.catalog.resolveBaseTypeOid(type.oid));
  return base !== undefined && isArrayType(base);
}

export function isArrayValued(scope: ExpressionScope, node: Node | undefined): boolean {
  const type = scope.builtins.resolveType(scope, node);

  return (
    ast.unwrap(node, "A_ArrayExpr") !== undefined ||
    ast.unwrap(node, "SubLink")?.subLinkType === "ARRAY_SUBLINK" ||
    ast.unwrap(node, "TypeCast")?.typeName?.arrayBounds !== undefined ||
    (typeof type === "object" && type !== null && isArrayType(type))
  );
}

function buildArrayCall({ lexpr, rexpr, location }: A_Expr, name: string): FuncCall {
  const funcname = ast.buildNames(["pg_catalog", name]);
  return { funcname, args: [lexpr, rexpr].filter((side) => side !== undefined), location };
}

function toCaseCondition(arg: Node | undefined, when: CaseWhen | undefined): Node | undefined {
  if (arg === undefined) {
    return when?.expr;
  }

  if (ast.unwrap(arg, "RowExpr") !== undefined) {
    return undefined;
  }

  const { expr, location } = when ?? {};
  return { A_Expr: { kind: "AEXPR_OP", name: EQUALS, lexpr: arg, rexpr: expr, location } };
}

const BOOLEAN = { names: ast.buildNames(["pg_catalog", "bool"]) };
const EQUALS = [{ String: { sval: "=" } }];

const NEGATED_KINDS: Readonly<Record<string, string>> = {
  AEXPR_OP_ANY: "AEXPR_OP_ALL",
  AEXPR_OP_ALL: "AEXPR_OP_ANY",
  AEXPR_BETWEEN: "AEXPR_NOT_BETWEEN",
  AEXPR_NOT_BETWEEN: "AEXPR_BETWEEN",
};

function listSharedKeys(branches: readonly (readonly RejectedKey[])[]): readonly RejectedKey[] {
  const [first = [], ...rest] = branches;

  return first.flatMap(({ key, builtins }) => {
    const matches = rest.map((keys) => keys.filter((each) => each.key === key));

    if (matches.some((match) => match.length === 0)) {
      return [];
    }

    return [{ key, builtins: [...builtins, ...matches.flat().flatMap((each) => each.builtins)] }];
  });
}
