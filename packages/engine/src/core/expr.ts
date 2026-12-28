import { aggregates } from "./aggregates";
import type { CatalogSnapshotAccessor, CatalogType } from "./catalog";
import { scopeBuilder } from "./relations";
import { joins } from "./joins";
import { type ArgType, type ColumnSource, type ExpressionScope, isType, scopes } from "./scope";
import { callRules } from "./calls";
import type {
  A_Const,
  A_Expr,
  BoolExpr,
  CaseExpr,
  CoalesceExpr,
  ColumnRef,
  FuncCall,
  MinMaxExpr,
  Node,
  ParseResult,
  SubLink,
  TypeCast,
  TypeName,
} from "@pgsql/types";
import { ast, type NodeHandlers, type Query } from "./ast";
import { JSONB_SCALAR_CAST_NAMES, resolveConstantPathNullability } from "./json-paths";
import {
  type BuiltinCall,
  type NullClass,
  expressionClasses,
  type Nullability,
  LITERAL,
  USER_CAST,
  UNPROVEN,
  buildCitedNonnull,
  buildNonnull,
  listBuiltins,
  buildNullable,
  buildNotBuiltin,
  removeBuiltins,
  FINITE_TIMESTAMP_FUNCTIONS,
  INFINITY_KEEPING_FUNCTIONS,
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

interface FindDomainCastNullabilityOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly names: readonly (string | undefined)[];
  readonly operand: CatalogType | "unknown-literal" | null;
}

interface ResolveOperationNullabilityOptions {
  readonly scope: ExpressionScope;
  readonly expression: A_Expr;
  readonly kind: string;
}

export function listTargetExpressions(body: Query): readonly (Node | undefined)[] {
  if (ast.isSetOperation(body)) {
    return [];
  }

  const values = (ast.getTargetList(body) ?? []).map((target) => {
    return ast.unwrap(target, "ResTarget")?.val;
  });

  const firstStar = values.findIndex((value) => {
    return ast.hasStar(ast.unwrap(value, "ColumnRef")) || ast.isFieldStar(value);
  });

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
      const cited = new Set([...builtins, ...used.flatMap(listBuiltins)]);
      return buildCitedNonnull(rule, [...cited]);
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

  findDefiningSource(scope: ExpressionScope, node: Node | undefined): ColumnSource | null {
    const sublink = ast.unwrap(node, "SubLink");

    if (sublink?.subLinkType === "EXPR_SUBLINK") {
      return scopeBuilder.findSubqueryColumn(scope, sublink).source;
    }

    const call = ast.unwrap(node, "FuncCall");

    if (call !== undefined && callRules.isColumnProjection(scope, call)) {
      const [projected] = call.args ?? [];
      const row = ast.unwrap(projected, "ColumnRef")?.fields ?? [];
      const fields = [...row, ...(call.funcname ?? []).slice(-1)];
      return row.length === 1
        ? { kind: "expression", scope, node: { ColumnRef: { fields } } }
        : null;
    }

    return null;
  }

  resolveNullability(scope: ExpressionScope, node: Node | undefined): Nullability {
    const grouped = scopes.findGroupingNull(scope, node);

    if (grouped !== null) {
      return grouped;
    }

    const [key] = ast.getEntry(node);
    const rule = ast.findHandler(this.rules, node);
    const narrowed = key === "ColumnRef" ? undefined : scopes.findNarrowedExpression(scope, node);

    if (rule === undefined) {
      return narrowed ?? this.applyRule("unlisted-expression-can-be-null", []);
    }

    return narrowed ?? rule(scope);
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
    return reference.kind === "unresolved" ? null : reference.nullability;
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

  private evaluateFunction(scope: ExpressionScope, call: FuncCall): Nullability {
    const lockstep = scope.setReturningCalls;

    if (lockstep.length > 1 && lockstep.includes(call)) {
      return buildNullable("set-returning-calls-pad-with-null");
    }

    const unnested = scopeBuilder.resolveFunctionSource(scope, call);

    if (unnested?.kind === "elements") {
      return scope.derived.resolve(unnested);
    }

    if (callRules.isNonnullExtensionCall(scope, call)) {
      return buildNonnull("extension-function-never-null");
    }

    const rule = callRules.resolvePlainFunctionRule(scope, call);

    if (typeof rule === "string") {
      return this.resolveReturnedNullability(scope, call) ?? this.applyRule(rule, []);
    }

    return this.mergeNullability({
      nullClass: rule.result,
      rule: rule.id,
      inputs:
        rule.result === "never-null"
          ? []
          : (call.args ?? []).map((arg) => this.resolveArgument(scope, arg)),
      builtins: scope.builtins.listCallBuiltins(scope, call),
    });
  }

  private resolveReturnedNullability(scope: ExpressionScope, call: FuncCall): Nullability | null {
    const value = scopeBuilder.findReturnedValue(scope, call);

    if (value === null) {
      return null;
    }

    return this.mergeNullability({
      nullClass: "all-args",
      rule: "sql-function-nonnull-with-nonnull-body",
      inputs: [removeBuiltins(scopes.resolveSourceNullability(scope, value))],
    });
  }

  private findDomainCastNullability({
    catalog,
    names,
    operand,
  }: FindDomainCastNullabilityOptions): Nullability | null {
    const found = catalog.findNamedType(names);
    const domain = found?.kind === "domain" ? found : null;

    const checked =
      domain !== null && catalog.listDomainChain(domain.oid).some((type) => type.domainNotNull);

    if (!checked || operand === null) {
      return null;
    }

    const relabels =
      operand !== "unknown-literal" && catalog.listDomainChain(operand.oid).includes(domain);

    return relabels ? null : buildNonnull("not-null-domain-cast-never-null");
  }

  private canBeJsonb(scope: ExpressionScope, node: Node | undefined): boolean {
    const commonTyped = ast.unwrap(node, "CoalesceExpr") ?? ast.unwrap(node, "MinMaxExpr");

    const inputs =
      commonTyped === undefined
        ? aggregates.findOrderedSetTypingArgs(scope, ast.unwrap(node, "FuncCall"))
        : null;

    const typedBy = commonTyped === undefined ? inputs : (commonTyped.args ?? []);

    if (typedBy !== null) {
      return typedBy.some((arg) => this.canBeJsonb(scope, arg));
    }

    return canHoldJsonb(scope, scope.builtins.resolveType(scope, node));
  }

  private evaluateCast(scope: ExpressionScope, cast: TypeCast): Nullability {
    const { arg, typeName } = cast;
    const argType = scopes.resolveArgType(scope, arg);
    const target = scope.catalog.findCastTypeName(typeName);
    const input = this.resolveNullability(scope, arg);
    const names = target === null ? [] : ast.listNames(typeName?.names);

    const domain = this.findDomainCastNullability({
      catalog: scope.catalog,
      names,
      operand: argType,
    });

    if (domain !== null) {
      return domain;
    }

    if (isNullableJsonbCast(scope, typeName) && this.canBeJsonb(scope, arg)) {
      return this.applyRule("jsonb-scalar-cast-can-be-null", []);
    }

    if (!scope.builtins.isBuiltinCast(scope, cast)) {
      return buildNotBuiltin(target ?? "cast");
    }

    const source = scope.builtins.resolveType(scope, arg);
    const casted = scope.catalog.findCastType(typeName);

    if (scope.builtins.canCastInfinityToNull(source, casted) && this.canBeInfinite(scope, arg)) {
      return this.applyRule("time-of-infinite-timestamp-can-be-null", []);
    }

    return this.applyCitedRule({
      rule: "cast-nonnull-with-nonnull-input",
      inputs: [input],
      builtins: scope.builtins.listCastBuiltins(scope, cast),
    });
  }

  private canBeInfinite(scope: ExpressionScope, node: Node | undefined): boolean {
    const call = ast.unwrap(node, "FuncCall");
    const cast = ast.unwrap(node, "TypeCast");
    const text = ast.getStringConstant(node);

    if (cast !== undefined) {
      return this.canBeInfinite(scope, cast.arg);
    }

    if (ast.unwrap(node, "A_Const") !== undefined) {
      return text !== null && /infinity/i.test(text);
    }

    if (call === undefined || !scope.builtins.isBuiltinCall(scope, call)) {
      return ast.unwrap(node, "SQLValueFunction") === undefined;
    }

    const name = ast.getBuiltinName(call.funcname) ?? "";

    return (
      !FINITE_TIMESTAMP_FUNCTIONS.has(name) &&
      (!INFINITY_KEEPING_FUNCTIONS.has(name) ||
        (call.args ?? []).some((arg) => this.canBeInfinite(scope, arg)))
    );
  }

  private evaluateAnyAll(scope: ExpressionScope, expression: A_Expr): Nullability {
    const rule = callRules.findOperatorRule(scope, expression);
    const array = ast.unwrap(expression.rexpr, "A_ArrayExpr");
    const elements = array?.elements ?? [];

    const inputs = [expression.lexpr, ...elements].map((node) => {
      return this.resolveNullability(scope, node);
    });

    if (rule?.result !== "all-args" || array === undefined) {
      return buildNullable("any-all-array-nonnull-with-nonnull-args");
    }

    if (!scope.builtins.isBuiltinOperation(scope, expression)) {
      return buildNotBuiltin(rule.names.join(" "));
    }

    return this.applyCitedRule({
      rule: "any-all-array-nonnull-with-nonnull-args",
      inputs,
      builtins: scope.builtins.listOperationBuiltins(scope, expression),
    });
  }

  private evaluateAnyAllSubquery(scope: ExpressionScope, sublink: SubLink): Nullability {
    const { operName: name = ast.buildNames(["="]), testexpr, location } = sublink;
    const expression: A_Expr = { kind: "AEXPR_OP", name, location };
    const rule = callRules.findOperatorRule(scope, expression);
    const tested = ast.unwrap(testexpr, "RowExpr")?.args ?? [testexpr];
    const values = tested.map((node) => this.resolveNullability(scope, node));

    if (rule?.result !== "all-args" || values.some((value) => value.kind === "nullable")) {
      return buildNullable("any-all-subquery-nonnull-with-nonnull-args");
    }

    const { inner, sources } = scopeBuilder.listSubqueryColumns(scope, sublink);

    if (sources.length !== tested.length) {
      return buildNullable("any-all-subquery-nonnull-with-nonnull-args");
    }

    const operands = tested.map((node, index) => {
      const type = scope.builtins.resolveSourceType(sources[index]);
      return [scope.builtins.resolveType(scope, node), scope.builtins.findCommonType([type])];
    });

    const builtins = scope.builtins.listComparedBuiltins({ expression, operands });

    if (builtins === null) {
      return buildNotBuiltin(rule.names.join(" "));
    }

    const columns = sources.map((source) => scopes.resolveSourceNullability(inner, source));

    return this.applyCitedRule({
      rule: "any-all-subquery-nonnull-with-nonnull-args",
      inputs: [...values, ...columns],
      builtins,
    });
  }

  private evaluateAExpr(scope: ExpressionScope, expression: A_Expr): Nullability {
    const kind = String(expression.kind);

    switch (kind) {
      case "AEXPR_OP_ANY":
      case "AEXPR_OP_ALL":
        return this.evaluateAnyAll(scope, expression);
      default:
        return this.resolveOperationNullability({ scope, expression, kind });
    }
  }

  private resolveOperationNullability({
    scope,
    expression,
    kind,
  }: ResolveOperationNullabilityOptions): Nullability {
    const inputs = ast.listOperands(expression).flatMap((node) => {
      return this.listOperandNullabilities(scope, node);
    });

    const rule = A_EXPR_RULES[kind];

    const operator =
      kind === "AEXPR_OP"
        ? (callRules.findArrayConcatRule(scope, expression) ??
          callRules.findOperatorRule(scope, expression))
        : undefined;

    if (rule === undefined && operator === undefined) {
      return this.applyRule("unlisted-expression-can-be-null", []);
    }

    const guarded = rule !== "nullif-can-be-null";

    if (!guarded) {
      return this.applyRule(rule, inputs);
    }

    if (!scope.builtins.isBuiltinOperation(scope, expression)) {
      return buildNotBuiltin(ast.getOperatorName(expression) ?? kind);
    }

    const builtins = scope.builtins.listOperationBuiltins(scope, expression);

    if (operator === undefined) {
      return this.applyCitedRule({
        rule: rule ?? "unlisted-expression-can-be-null",
        inputs,
        builtins,
      });
    }

    const constant = resolveConstantPathNullability(scope.snapshot, expression);

    if (constant !== null) {
      return constant;
    }

    const read = scope.derived.listKeyReadInputs(scope, expression);

    const merged =
      read === null
        ? ({ nullClass: operator.result, rule: operator.id, inputs } as const)
        : ({ nullClass: "all-args", rule: KEY_READ, inputs: read } as const);

    return this.mergeNullability({ ...merged, builtins });
  }

  private evaluateCase(scope: ExpressionScope, caseExpr: CaseExpr): Nullability {
    const results = callRules.listCaseResults(scope, caseExpr);

    const arms = results.map(([arm, result]) => this.resolveNullability(arm, result));
    const types = results.map(([arm, result]) => scope.builtins.resolveType(arm, result));

    if (caseExpr.defresult === undefined) {
      return this.applyRule("case-without-else-can-be-null", []);
    }

    return this.applyRule(
      "case-nonnull-with-nonnull-results",
      scope.builtins.replaceUserCastArms({ types, arms, replacement: USER_CAST }),
    );
  }

  private applyGuards(scope: ExpressionScope, { boolop, args = [] }: BoolExpr): ExpressionScope {
    switch (boolop) {
      case "AND_EXPR":
        return this.applyAndGuards(scope, args);
      case "OR_EXPR":
        return this.applyOrGuards(scope, args);
      default:
        return scope;
    }
  }

  private applyOrGuards(scope: ExpressionScope, args: readonly Node[]): ExpressionScope {
    const narrowed = scopes.addNarrowedKeys({
      scope,
      keys: args.flatMap((arg) => callRules.listFailedNullTests(scope, arg)),
      by: "or-guard",
    });

    return { ...narrowed, windowInput: scope.windowInput ?? scope };
  }

  private applyAndGuards(scope: ExpressionScope, args: readonly Node[]): ExpressionScope {
    const narrowed = scopes.addNarrowedKeys({
      scope,
      keys: args.flatMap((arg) => callRules.listNotNullTested(scope, arg)),
      by: "and-guard",
    });

    const guarded = { ...narrowed, windowInput: scope.windowInput ?? scope };
    const countedGroup = args.map((arg) => aggregates.findCountedGroup(scope, arg)).find(Boolean);
    return countedGroup === undefined ? guarded : { ...guarded, countedGroup };
  }

  private resolveArgument(scope: ExpressionScope, arg: Node): Nullability {
    const row = scopes.findStarredRow(scope, ast.unwrap(arg, "ColumnRef"));

    return row === null
      ? this.resolveNullability(scope, arg)
      : scopes.resolveRowNullability({ scope, owner: scope, entry: row.entry });
  }

  private listOperandNullabilities(scope: ExpressionScope, node: Node): readonly Nullability[] {
    const fields = ast.unwrap(node, "RowExpr")?.args;

    return fields === undefined
      ? [this.resolveNullability(scope, node)]
      : fields.flatMap((field) => this.listOperandNullabilities(scope, field));
  }

  private evaluateArgs(scope: ExpressionScope, body: CoalesceExpr | MinMaxExpr) {
    const args = body.args ?? [];

    return scope.builtins.replaceUserCastArms({
      types: args.map((arg) => scope.builtins.resolveType(scope, arg)),
      arms: args.map((arg) => this.resolveNullability(scope, arg)),
      replacement: USER_CAST,
    });
  }

  private buildNodeRules(): NodeRules {
    return {
      A_Const: (_, body) => {
        const isNull = body.isnull === true;
        return this.applyRule(isNull ? "null-constant-is-null" : "constant-never-null", []);
      },
      TypeCast: (scope, body) => this.evaluateCast(scope, body),
      ParamRef: (scope, body) => {
        const argument = scopes.resolveReference(scope, scopes.toArgumentRef(Number(body.number)));

        if (argument.kind === "column") {
          return argument.nullability;
        }

        const param = scope.params.find((candidate) => candidate.index === body.number);

        if (param?.nullable === "no") {
          return this.applyRule("nonnull-parameter-never-null", []);
        }

        return this.applyRule("parameter-can-be-null", []);
      },
      BoolExpr: (scope, body) => {
        const args = body.args ?? [];
        const guarded = this.applyGuards(scope, body);

        const types = args.map((arg) => scope.builtins.resolveType(guarded, arg));

        return this.applyRule(
          "boolean-operator-nonnull-with-nonnull-args",
          scope.builtins.replaceUserCastArms({
            types,
            arms: args.map((arg) => this.resolveNullability(guarded, arg)),
            replacement: USER_CAST,
            target: scope.builtins.findBuiltinType("bool"),
          }),
        );
      },
      NullTest: () => this.applyRule("null-test-never-null", []),
      BooleanTest: () => this.applyRule("boolean-test-never-null", []),
      A_Expr: (scope, body) => this.evaluateAExpr(scope, body),
      CoalesceExpr: (scope, body) => {
        const args = body.args ?? [];
        const types = args.map((arg) => scope.builtins.resolveType(scope, arg));

        if (scope.builtins.canCombineSafely(types) && joins.isEitherSidePresent(scope, args)) {
          return buildNonnull("matched-join-key-never-null");
        }

        return this.applyRule(
          "coalesce-nonnull-with-any-nonnull-arg",
          this.evaluateArgs(scope, body),
        );
      },
      MinMaxExpr: (scope, body) => {
        return this.applyRule(
          "greatest-least-nonnull-with-any-nonnull-arg",
          this.evaluateArgs(scope, body),
        );
      },
      CaseExpr: (scope, body) => this.evaluateCase(scope, body),
      SubLink: (scope, body) => {
        switch (body.subLinkType) {
          case "EXPR_SUBLINK":
            return aggregates.resolveScalarSubquery(scope, body);
          case "EXISTS_SUBLINK":
            return this.applyRule("exists-never-null", []);
          case "ARRAY_SUBLINK":
            return this.applyRule("array-subquery-never-null", []);
          case "ANY_SUBLINK":
          case "ALL_SUBLINK":
            return this.evaluateAnyAllSubquery(scope, body);
          default:
            return UNPROVEN;
        }
      },
      MergeSupportFunc: () => buildNonnull("merge-action-never-null"),
      A_ArrayExpr: () => this.applyRule("array-constructor-never-null", []),
      RowExpr: () => this.applyRule("row-constructor-never-null", []),
      JsonObjectConstructor: () => this.applyRule("json-constructor-never-null", []),
      JsonArrayConstructor: () => this.applyRule("json-constructor-never-null", []),
      JsonSerializeExpr: (scope, body) => {
        const input = this.resolveNullability(scope, body.expr?.raw_expr);

        return this.applyRule("json-serialize-nonnull-with-nonnull-input", [input]);
      },
      XmlExpr: (scope, body) => {
        if (body.op !== "IS_XMLCONCAT") {
          return this.applyRule("unlisted-expression-can-be-null", []);
        }

        const args = body.args ?? [];

        return this.applyRule(
          "xmlconcat-nonnull-with-any-nonnull-arg",
          scope.builtins.replaceUserCastArms({
            types: args.map((arg) => scope.builtins.resolveType(scope, arg)),
            arms: args.map((arg) => this.resolveNullability(scope, arg)),
            replacement: USER_CAST,
            target: scope.builtins.findBuiltinType("xml"),
          }),
        );
      },
      SQLValueFunction: (_, body) => {
        if (body.op === "SVFOP_CURRENT_SCHEMA") {
          return this.applyRule("current-schema-can-be-null", []);
        }

        return this.applyRule("sql-value-function-never-null", []);
      },
      CollateClause: (scope, body) => {
        return this.applyRule("collate-nonnull-with-nonnull-input", [
          this.resolveNullability(scope, body.arg),
        ]);
      },
      A_Indirection: () => this.applyRule("subscript-can-be-null", []),
      GroupingFunc: () => this.applyRule("grouping-never-null", []),
      FuncCall: (scope, body) => {
        const cast = scope.builtins.findFunctionCast(scope, body);

        if (cast !== null) {
          return this.evaluateCast(scope, cast);
        }

        if (
          aggregates.isAggregateOrWindowCall(scope, body) &&
          scope.builtins.isBuiltinCall(scope, body)
        ) {
          return aggregates.resolveAggregateOrWindowCall(scope, body);
        }

        return this.evaluateFunction(scope, body);
      },
      NamedArgExpr: (scope, body) => this.resolveNullability(scope, body.arg),
      ColumnRef: (scope, body) => {
        const reference = scopes.resolveReference(scope, body);
        return reference.kind === "unresolved" ? UNPROVEN : reference.nullability;
      },
    };
  }
}

export function isNullableJsonbCast(
  scope: ExpressionScope,
  typeName: TypeName | undefined,
): boolean {
  const { catalog, snapshot } = scope;
  const type = catalog.findCastType(typeName);
  const base = snapshot.types.get(catalog.resolveBaseTypeOid(type?.oid ?? 0));
  const isScalar = base !== undefined && JSONB_SCALAR_CAST_NAMES.has(catalog.toTypeName(base));
  const refusesNull = catalog.listDomainChain(type?.oid ?? 0).some((item) => item.domainNotNull);
  return snapshot.serverVersion >= 180000 && isScalar && !refusesNull;
}

export function canHoldJsonb({ catalog }: ExpressionScope, type: ArgType): boolean {
  return type === null || (isType(type) && catalog.findBaseType(type).name === "jsonb");
}

export const expressionNullability = new ExpressionNullabilityResolver();

const KEY_READ = "json-key-nonnull-when-always-filled";

type JsValue = string | number | boolean;

export type Constant =
  | { readonly kind: "value"; readonly value: JsValue; readonly lossless: boolean }
  | { readonly kind: "null" };

export interface TypedExpression {
  readonly type: SqlType;
  readonly nullability: Nullability;
}

interface ResolveTypedConstantOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly expression: Node | undefined;
  readonly described: SqlType;
}

class ConstantLiteralReader {
  parseConstant(node: A_Const | undefined): Constant | undefined {
    if (node === undefined) {
      return undefined;
    }

    if (node.isnull === true) {
      return { kind: "null" };
    }

    if (node.ival !== undefined) {
      return { kind: "value", value: Number(node.ival.ival ?? 0), lossless: true };
    }

    if (node.boolval !== undefined) {
      return { kind: "value", value: node.boolval.boolval === true, lossless: true };
    }

    const decimal = node.fval?.fval;

    if (decimal !== undefined) {
      return { kind: "value", value: Number(decimal), lossless: false };
    }

    const text = node.sval?.sval;
    return text === undefined ? undefined : { kind: "value", value: text, lossless: true };
  }

  collectConstants(
    catalog: CatalogSnapshotAccessor,
    expression: Node | undefined,
  ): readonly Constant[] | null {
    const arms = this.findCaseArms(expression);

    if (arms === null) {
      const constant = this.findConstant(catalog, expression);
      return constant === null ? null : [constant];
    }

    const nested = arms.map((arm) => this.collectConstants(catalog, arm));
    return nested.every((arm) => arm !== null) ? nested.flat() : null;
  }

  resolveTypedConstant({
    catalog,
    expression,
    described,
  }: ResolveTypedConstantOptions): TypedExpression | null {
    const constants = this.collectConstants(catalog, expression);
    return constants === null ? null : this.buildTypedConstants(constants, described);
  }

  buildTypedConstants(constants: readonly Constant[], described: SqlType): TypedExpression {
    const values = constants.flatMap((constant) => (constant.kind === "value" ? [constant] : []));
    const nullability = values.length === constants.length ? LITERAL : NULL_CONSTANT;
    const exact = described.kind === "scalar" ? LOSSLESS_TYPES[described.name] : null;

    const keepsLiterals = values.every(
      (constant) => constant.lossless && typeof constant.value === exact,
    );

    if (values.length === 0 || !keepsLiterals) {
      return { type: described, nullability };
    }

    const members = values.map((constant): SqlType => ({
      kind: "literal",
      value: constant.value,
      base: described,
    }));

    const [only] = members;
    const type: SqlType = members.length === 1 ? only : { kind: "union", members };
    return { type, nullability };
  }

  private findConstant(
    catalog: CatalogSnapshotAccessor,
    expression: Node | undefined,
  ): Constant | null {
    const plain = this.parseConstant(ast.unwrap(expression, "A_Const"));

    if (plain !== undefined) {
      return plain;
    }

    const cast = ast.unwrap(expression, "TypeCast");
    const inner = this.parseConstant(ast.unwrap(cast?.arg, "A_Const"));

    if (inner === undefined) {
      return null;
    }

    if (inner.kind === "null") {
      return inner;
    }

    const target = catalog.findCastTypeName(cast?.typeName);
    return target !== null && LOSSLESS_TYPES[target] === typeof inner.value ? inner : null;
  }

  private findCaseArms(expression: Node | undefined): readonly (Node | undefined)[] | null {
    const caseExpr = ast.unwrap(expression, "CaseExpr");

    if (caseExpr === undefined) {
      return null;
    }

    const results = (caseExpr.args ?? []).map((arm) => ast.unwrap(arm, "CaseWhen")?.result);
    return [...results, caseExpr.defresult ?? { A_Const: { isnull: true } }];
  }
}

export const constantLiterals = new ConstantLiteralReader();

const LOSSLESS_TYPES: Readonly<Record<string, "string" | "number" | "boolean">> = {
  text: "string",
  varchar: "string",
  citext: "string",
  int2: "number",
  int4: "number",
  float8: "number",
  bool: "boolean",
};

const NULL_CONSTANT = buildNullable("constants-with-null-can-be-null");

const A_EXPR_RULES: Readonly<Record<string, string>> = {
  AEXPR_DISTINCT: "distinct-test-never-null",
  AEXPR_NOT_DISTINCT: "distinct-test-never-null",
  AEXPR_NULLIF: "nullif-can-be-null",
  AEXPR_IN: "in-list-nonnull-with-nonnull-args",
  AEXPR_LIKE: "pattern-match-nonnull-with-nonnull-args",
  AEXPR_ILIKE: "pattern-match-nonnull-with-nonnull-args",
  AEXPR_SIMILAR: "pattern-match-nonnull-with-nonnull-args",
  AEXPR_BETWEEN: "between-nonnull-with-nonnull-args",
  AEXPR_NOT_BETWEEN: "between-nonnull-with-nonnull-args",
  AEXPR_BETWEEN_SYM: "between-nonnull-with-nonnull-args",
  AEXPR_NOT_BETWEEN_SYM: "between-nonnull-with-nonnull-args",
};
