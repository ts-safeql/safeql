import type {
  A_Expr,
  A_Indirection,
  FuncCall,
  JsonOutput,
  Node,
  ParseResult,
  SubLink,
  TypeCast,
} from "@pgsql/types";
import {
  type ArgType,
  type ColumnSource,
  type ExpressionScope,
  SourceCache,
  isType,
  scopes,
} from "./scope";
import { ast, type Selection } from "./ast";
import { expressionNullability } from "./expr";
import { type Overload, type OverloadResolver, toOverloadResolver } from "./overloads";
import { scopeBuilder } from "./relations";
import {
  FIRST_USER_OID,
  isArrayType,
  isUserCast,
  type CatalogSnapshotAccessor,
  type CatalogType,
  type CastRow,
  type FunctionRow,
} from "./catalog";
import {
  CASTS_OF_INFINITY_TO_NULL,
  STRICT_OPERATOR_EXTENSIONS,
  type BuiltinCall,
  type Nullability,
} from "./rules";
import type { Oid, ResolvedCall } from "./types";

type Oids = readonly Oid[];
type CitedNode = A_Expr | FuncCall | TypeCast;

interface CatalogBuiltinResolverOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly params: Oids;
}

type TypeOf = (node: Node | undefined) => ArgType;

type OperatorCheck = readonly [name: string | null, operands: readonly ArgType[]];

interface ResolveCastCallTypeOptions {
  readonly call: FuncCall;
  readonly types: readonly ArgType[];
  readonly candidates: readonly Overload[];
}

interface IsCallOfCastFunctionOptions {
  readonly call: FuncCall;
  readonly source: CatalogType;
  readonly target: CatalogType;
}

type RecordCallOptions = {
  scope: ExpressionScope;
  call: FuncCall;
  kind: ResolvedCall["kind"];
  levelsUp?: number;
};

interface ReplaceUserCastArmsOptions {
  readonly types: readonly ArgType[];
  readonly arms: readonly Nullability[];
  readonly replacement: Nullability;
  readonly target?: ArgType;
}

interface ListComparedBuiltinsOptions {
  readonly expression: A_Expr;
  readonly operands: readonly (readonly ArgType[])[];
}

interface HasNoUserCastsOptions {
  readonly casts: readonly CastRow[];
  readonly source: CatalogType;
  readonly target?: CatalogType;
  readonly implicitOnly: boolean;
}

export class CatalogBuiltinResolver {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly params: Oids;
  private readonly overloads: OverloadResolver;
  private readonly expressionTypes = new Map<Node, ArgType>();
  private readonly sourceTypes = new SourceCache<ArgType>();
  private readonly calls = new Map<FuncCall, ResolvedCall>();
  private readonly cited = new Map<CitedNode, readonly BuiltinCall[]>();

  constructor(options: CatalogBuiltinResolverOptions) {
    this.catalog = options.catalog;
    this.overloads = toOverloadResolver(options.catalog);
    this.params = options.params;
  }

  resolveType(scope: ExpressionScope, node: Node | undefined): ArgType {
    const known = scopes.resolveArgType(scope, node) ?? findRowType(scope, node);

    if (known !== null) {
      return known;
    }

    const param = Number(ast.unwrap(node, "ParamRef")?.number);
    const reference = param > 0 ? scopes.toArgumentRef(param) : ast.unwrap(node, "ColumnRef");
    const slot = scopes.findLocated(scope, reference)?.slot;

    if (typeof slot === "object" && slot !== null) {
      return this.resolveSourceType({ kind: "slot", scope, slot });
    }

    if (param > 0) {
      return this.catalog.snapshot.types.get(this.params[param - 1] ?? 0) ?? null;
    }

    if (node === undefined) {
      return null;
    }

    const remembered = this.expressionTypes.get(node);

    if (remembered !== undefined) {
      return remembered;
    }

    const defining = expressionNullability.findDefiningSource(scope, node);

    if (defining !== null) {
      const found = this.resolveSourceType(defining);

      if (found !== null) {
        this.expressionTypes.set(node, found);
      }

      return found;
    }

    const type = this.resolveExpressionType(scope, node);
    this.expressionTypes.set(node, type);
    return type;
  }

  private resolveExpressionType(scope: ExpressionScope, node: Node): ArgType {
    const [key, body] = ast.getEntry(node);

    switch (key) {
      case "A_Expr":
        return this.resolveOperationType(scope, body);
      case "BoolExpr":
      case "NullTest":
      case "BooleanTest":
      case "JsonIsPredicate":
        return this.findBuiltinType("bool");
      case "GroupingFunc":
        return this.findBuiltinType("int4");
      case "SQLValueFunction":
        return this.findBuiltinType(
          VALUE_FUNCTION_TYPES[String(body.op).replace(/_N$/, "")] ?? "name",
        );
      case "CoalesceExpr":
      case "MinMaxExpr":
        return this.resolveCommonType(scope, body.args ?? []);
      case "CaseExpr": {
        const types = ast.listCaseResults(body).map((node) => this.resolveType(scope, node));
        return this.findCommonType(
          body.defresult === undefined ? [...types, "unknown-literal"] : types,
        );
      }
      case "CollateClause":
        return this.resolveType(scope, body.arg);
      case "A_Indirection":
        return this.resolveIndirectionType(scope, body);
      case "JsonFuncExpr":
        return this.resolveReturningType(body.output, JSON_FUNCTION_TYPES[String(body.op)]);
      case "JsonObjectConstructor":
      case "JsonArrayConstructor":
        return this.resolveReturningType(
          body.output,
          this.findConstructedType(scope, ast.listJsonInputs(body.exprs)),
        );
      case "JsonObjectAgg":
        return this.resolveReturningType(
          body.constructor?.output,
          this.findConstructedType(scope, [body.arg?.value?.raw_expr]),
        );
      case "JsonArrayAgg":
        return this.resolveReturningType(
          body.constructor?.output,
          this.findConstructedType(scope, [body.arg?.raw_expr]),
        );
      case "JsonArrayQueryConstructor":
        return this.resolveReturningType(body.output, undefined);
      case "JsonParseExpr":
      case "JsonScalarExpr":
        return this.resolveReturningType(body.output, "json");
      case "JsonSerializeExpr":
        return this.resolveReturningType(body.output, "text");
      case "XmlExpr":
        return this.findBuiltinType(body.op === "IS_DOCUMENT" ? "bool" : "xml");
      case "XmlSerialize":
        return this.catalog.findCastType(body.typeName);
      case "FuncCall":
        return this.resolveCallType(scope, body);
      case "SubLink":
        return this.resolveSublinkType(scope, body);
      default:
        return null;
    }
  }

  findCommonType(types: readonly ArgType[]): ArgType {
    return types.every((type) => type === "unknown-literal")
      ? this.findBuiltinType("text")
      : this.overloads.findCommonType(types);
  }

  resolveSourceType(given: ColumnSource | null): ArgType {
    return this.sourceTypes.resolve(given, (source) => this.buildSourceType(source));
  }

  private resolveSublinkType(scope: ExpressionScope, sublink: SubLink): ArgType {
    switch (sublink.subLinkType) {
      case "ARRAY_SUBLINK":
        return this.resolveArrayType(scope, sublink);
      case "EXISTS_SUBLINK":
      case "ANY_SUBLINK":
      case "ALL_SUBLINK":
        return this.findBuiltinType("bool");
      default:
        return null;
    }
  }

  private resolveArrayType(scope: ExpressionScope, sublink: SubLink): ArgType {
    const { source } = scopeBuilder.findSubqueryColumn(scope, sublink);
    const type = this.resolveSourceType(source);
    const element = type === "unknown-literal" ? this.findBuiltinType("text") : type;

    if (!isType(element)) {
      return null;
    }

    return isArrayType(element) ? element : this.catalog.findArrayType(element.oid);
  }

  private buildSourceType(source: ColumnSource | null): ArgType {
    switch (source?.kind) {
      case "expression":
        return source.scope.builtins.resolveType(source.scope, source.node);
      case "values":
        return this.resolveCommonType(source.scope, source.nodes);
      case "setop":
        return this.overloads.findCommonType(
          (["larg", "rarg"] as const).map((key) => {
            const arm = scopes.findArmScope(source.scope, key);
            const output = arm === undefined ? null : scopeBuilder.buildOutputColumns(arm);
            return this.resolveSourceType(output?.columns[source.index]?.source ?? null);
          }),
        );
      case "recursive":
        return this.resolveSourceType(source.anchor[source.index] ?? null);
      case "elements": {
        const array = this.resolveType(source.scope, source.array);
        const element = typeof array === "object" ? array?.element : undefined;
        return this.catalog.snapshot.types.get(element ?? 0) ?? null;
      }
      case "stored":
        return this.catalog.snapshot.types.get(source.column.typeOid) ?? null;
      case "known":
        return this.catalog.snapshot.types.get(source.typeOid ?? 0) ?? null;
      default:
        return null;
    }
  }

  recordCall({ scope, call, kind, levelsUp }: RecordCallOptions) {
    const [builtin] = this.listCallBuiltins(scope, call);
    const previous = this.calls.get(call);
    this.calls.set(call, { ...builtin, kind, levelsUp: levelsUp ?? previous?.levelsUp });
  }

  listResolvedCalls(tree: ParseResult): ResolvedCall[] {
    if (this.calls.size === 0) {
      return [];
    }

    return ast.collectNodes(tree, "FuncCall").flatMap((call) => this.calls.get(call) ?? []);
  }

  listOperationBuiltins(scope: ExpressionScope, expression: A_Expr): readonly BuiltinCall[] {
    return this.findCited(expression, () => this.resolveOperationBuiltins(scope, expression));
  }

  listCallBuiltins(scope: ExpressionScope, call: FuncCall): readonly BuiltinCall[] {
    return this.findCited(call, () => this.resolveCallBuiltins(scope, call));
  }

  listCastBuiltins(scope: ExpressionScope, cast: TypeCast): readonly BuiltinCall[] {
    return this.findCited(cast, () => this.resolveCastBuiltins(scope, cast));
  }

  private findCited(
    node: CitedNode,
    resolve: () => readonly BuiltinCall[],
  ): readonly BuiltinCall[] {
    const known = this.cited.get(node) ?? resolve();
    this.cited.set(node, known);
    return known;
  }

  private resolveOperationBuiltins(scope: ExpressionScope, expression: A_Expr) {
    if (isNullTest(expression)) {
      return [];
    }

    const resolveFromCatalog: TypeOf = (node) => this.resolveType(scope, node);
    const comparisons = listComparisons({ scope, expression, typeOf: resolveFromCatalog });
    return this.listOperatorBuiltins(expression, comparisons);
  }

  private listOperatorBuiltins(
    expression: A_Expr,
    comparisons: readonly OperatorCheck[],
  ): readonly BuiltinCall[] {
    const ids = comparisons.map(([name, types]) => {
      return findOnlyBuiltin(
        this.overloads.listOperators({ names: expression.name, name: name ?? "", types }),
      );
    });

    return [...new Set(ids)].map((id) => ({ location: Number(expression.location), id }));
  }

  private resolveCallBuiltins(scope: ExpressionScope, call: FuncCall) {
    const types = listArguments(call).map((arg) => this.resolveType(scope, arg));
    const candidates = this.overloads.listFunctions(call, types);
    const id = this.canBeCast(call, types) ? null : findOnlyBuiltin(candidates);
    return [{ location: Number(call.location), id }];
  }

  private resolveCastBuiltins(scope: ExpressionScope, cast: TypeCast): readonly BuiltinCall[] {
    const source = this.resolveType(scope, cast.arg);
    const target = this.catalog.findCastType(cast.typeName);
    const location = Number(cast.location);

    if (!isType(source) || target === null) {
      return [{ location, id: null }];
    }

    const [from, to] = [source, target].map((type) => this.catalog.resolveBaseTypeOid(type.oid));

    const row = this.catalog.findCastRows(from).find((candidate) => {
      return from !== to && candidate.sourceType === from && candidate.targetType === to;
    });

    const called = row !== undefined && row.functionOid !== 0 && !isUserCast(row);
    return [{ location, id: called ? row.functionOid : null }];
  }

  isBuiltinOperation(scope: ExpressionScope, expression: A_Expr): boolean {
    if (isNullTest(expression)) {
      return true;
    }

    const resolveInScope: TypeOf = (node) => scopes.resolveArgType(scope, node);
    const resolveFromCatalog: TypeOf = (node) => this.resolveType(scope, node);
    const comparisons = listComparisons({ scope, expression, typeOf: resolveInScope });

    const certain = comparisons.every(([name, types]) => {
      return name !== null && !this.catalog.hasUserOperator(name) && this.canCoerceSafely(types);
    });

    const typeOf = certain ? resolveInScope : resolveFromCatalog;

    return listComparisons({ scope, expression, typeOf }).every((check) => {
      return this.isBuiltinOperator(check, expression.name);
    });
  }

  listComparedBuiltins({
    expression,
    operands,
  }: ListComparedBuiltinsOptions): readonly BuiltinCall[] | null {
    const name = ast.getOperatorName(expression);
    const comparisons = operands.map((types): OperatorCheck => [name, types]);
    const isBuiltin = comparisons.every((each) => this.isBuiltinOperator(each, expression.name));
    return isBuiltin ? this.listOperatorBuiltins(expression, comparisons) : null;
  }

  isBuiltinEquality(types: readonly ArgType[]): boolean {
    return this.isBuiltinOperator(["=", types]);
  }

  isBuiltinCall(scope: ExpressionScope, call: FuncCall): boolean {
    const name = ast.getBuiltinName(call.funcname);

    if (name === null) {
      return false;
    }

    const shadowed = this.catalog.hasUserFunction(name);
    const written = listArguments(call).map((arg) => scopes.resolveArgType(scope, arg));

    if (!shadowed && this.canCoerceSafely(written)) {
      return true;
    }

    const types = listArguments(call).map((arg) => this.resolveType(scope, arg));
    const candidates = this.overloads.listFunctions(call, types);
    return this.canCallSafely(candidates, types) && !this.canBeCast(call, types);
  }

  isBuiltinCast(scope: ExpressionScope, cast: TypeCast): boolean {
    const { arg } = cast;

    if (scopes.resolveArgType(scope, arg) === "unknown-literal") {
      return true;
    }

    const target = this.catalog.findCastType(cast.typeName);
    return this.canCastSafely(() => this.resolveType(scope, arg), target);
  }

  canAssignSafely(given: ArgType, typeOid: Oid): boolean {
    const source = given === "unknown-literal" ? this.findBuiltinType("text") : given;
    const target = this.catalog.snapshot.types.get(typeOid) ?? null;
    const isBuiltin = source !== null && this.canCastSafely(() => source, target);
    return isBuiltin && !this.canCastInfinityToNull(source, target);
  }

  canCastInfinityToNull(source: ArgType, target: CatalogType | null): boolean {
    if (!isType(source) || target === null) {
      return false;
    }

    const [from, to] = [source, target].map((type) => {
      return this.catalog.toTypeName(this.catalog.findBaseType(type));
    });

    return CASTS_OF_INFINITY_TO_NULL.has(`${from} ${to}`);
  }

  findFunctionCast(scope: ExpressionScope, call: FuncCall): TypeCast | null {
    const [arg, ...rest] = call.args ?? [];
    const target = this.findCalledType(call);

    if (target === null || rest.length > 0 || ast.hasAggregateSyntax(call)) {
      return null;
    }

    const type = this.resolveType(scope, arg);
    const isConstant = ast.unwrap(arg, "A_Const") !== undefined;
    const source = isConstant ? type : this.findCommonType([type]);

    const isCast =
      (this.canBeCast(call, [source]) && this.canConvert(source, target)) ||
      (isType(source) && this.isCallOfCastFunction({ call, source, target }));

    return isCast ? { arg, typeName: { names: call.funcname }, location: call.location } : null;
  }

  isNonVolatileCall(call: FuncCall): boolean {
    const count = listArguments(call).length;
    const visible = this.listVisibleFunctions(ast.listNames(call.funcname));

    const isFixed = (row: FunctionRow) => {
      const usesDefaults = row.defaultCount > 0 && row.argTypes.length > count;
      return !row.volatile && !usesDefaults;
    };

    return visible.length > 0 && visible.every(isFixed);
  }

  isNonVolatileOperation(expression: A_Expr): boolean {
    const name = ast.listNames(expression.name).at(-1);
    const names = BETWEEN_OPERATORS[String(expression.kind)] ?? (name === undefined ? [] : [name]);

    return names.every((each) => {
      const rows = this.catalog.findOperatorRows(each);
      return rows.length > 0 && rows.every((row) => !row.volatile);
    });
  }

  findOnlyExtension(names: readonly (string | undefined)[]): string | null {
    const [only, ...others] = this.listVisibleFunctions(names);
    return only !== undefined && others.length === 0 ? only.extension : null;
  }

  canReturnSet(scope: ExpressionScope, call: FuncCall): boolean {
    const visible = this.listVisibleFunctions(ast.listNames(call.funcname));
    const returning = visible.filter((row) => row.returnsSet);

    if (returning.length === 0 || hasNamedArguments(call)) {
      return returning.length > 0;
    }

    const types = listArguments(call).map((arg) => this.resolveType(scope, arg));
    const called = new Set(this.overloads.listFunctions(call, types).map(({ row }) => row.oid));
    return called.size === 0 || returning.some((row) => called.has(row.oid));
  }

  findCalledFunction(scope: ExpressionScope, call: FuncCall): FunctionRow | null {
    const visible = this.listVisibleFunctions(ast.listNames(call.funcname));
    const named = (call.args ?? []).flatMap((arg) => ast.unwrap(arg, "NamedArgExpr")?.name ?? []);

    const called = named.length === 0 ? this.listCalledOids(scope, call) : null;

    const [only = null, ...others] = visible.filter((row) => {
      return (
        called?.has(row.oid) ?? named.every((name) => row.body?.argNames.includes(name) ?? true)
      );
    });

    return others.length === 0 ? only : null;
  }

  findCalledSignature(scope: ExpressionScope, call: FuncCall): readonly string[] | null {
    if (hasNamedArguments(call)) {
      return null;
    }

    const types = listArguments(call).map((arg) => this.resolveType(scope, arg));
    const [only, ...others] = this.overloads.listFunctions(call, types);
    const settled = only !== undefined && others.length === 0 && isTrusted(only);
    return settled && !this.canBeCast(call, types) ? this.listArgumentNames(only) : null;
  }

  listOperatorSignatures(
    scope: ExpressionScope,
    expression: A_Expr,
  ): readonly (readonly string[])[] {
    const { candidates } = this.listOperatorCandidates(scope, expression);
    return candidates.map((candidate) => this.listArgumentNames(candidate));
  }

  private listArgumentNames({ args }: Overload): readonly string[] {
    return args.map((arg) => this.catalog.snapshot.types.get(arg)?.name ?? "");
  }

  private listCalledOids(scope: ExpressionScope, call: FuncCall): ReadonlySet<Oid> {
    const types = listArguments(call).map((arg) => this.resolveType(scope, arg));
    const isCast = this.canBeCast(call, types) && this.findCalledType(call)?.kind !== "composite";

    return new Set(
      isCast ? [] : this.overloads.listFunctions(call, types).map(({ row }) => row.oid),
    );
  }

  private listVisibleFunctions(names: readonly (string | undefined)[]): readonly FunctionRow[] {
    const [name = "", schema] = [...names].reverse();

    return this.catalog.findFunctionRows(name).filter((row) => {
      return schema === undefined ? this.catalog.isOnSearchPath(row) : row.schema === schema;
    });
  }

  private resolveOperationType(scope: ExpressionScope, expression: A_Expr): ArgType {
    switch (expression.kind) {
      case "AEXPR_OP":
      case "AEXPR_LIKE":
      case "AEXPR_ILIKE":
      case "AEXPR_SIMILAR":
        return this.resolveOperatorType(scope, expression);
      case "AEXPR_NULLIF":
        return this.resolveComparedType(scope, expression);
      case "AEXPR_OP_ANY":
      case "AEXPR_OP_ALL":
      case "AEXPR_DISTINCT":
      case "AEXPR_NOT_DISTINCT":
      case "AEXPR_IN":
      case "AEXPR_BETWEEN":
      case "AEXPR_NOT_BETWEEN":
      case "AEXPR_BETWEEN_SYM":
      case "AEXPR_NOT_BETWEEN_SYM":
        return this.findBuiltinType("bool");
      case undefined:
        return null;
    }
  }

  private resolveOperatorType(scope: ExpressionScope, expression: A_Expr): ArgType {
    const { candidates, types } = this.listOperatorCandidates(scope, expression);
    return this.overloads.resolveResultType(candidates, types);
  }

  private resolveComparedType(scope: ExpressionScope, expression: A_Expr): ArgType {
    const { candidates, types } = this.listOperatorCandidates(scope, expression);
    return this.overloads.resolveFirstArgument(candidates, types);
  }

  private listOperatorCandidates(scope: ExpressionScope, expression: A_Expr) {
    const sides = [expression.lexpr, expression.rexpr].filter((side) => side !== undefined);
    const types = sides.map((side) => this.resolveType(scope, side));
    const name = ast.listNames(expression.name).at(-1) ?? "";
    const candidates = this.overloads.listOperators({ names: expression.name, name, types });
    return { candidates, types };
  }

  private resolveCallType(scope: ExpressionScope, call: FuncCall): ArgType {
    const types = listArguments(call).map((arg) => this.resolveType(scope, arg));
    const candidates = this.overloads.listFunctions(call, types);

    return this.canBeCast(call, types)
      ? this.resolveCastCallType({ call, types, candidates })
      : this.overloads.resolveResultType(candidates, types);
  }

  private resolveCastCallType({ call, types, candidates }: ResolveCastCallTypeOptions): ArgType {
    const target = this.findCalledType(call);
    const same = candidates.every(({ row }) => row.resultType === target?.oid);
    return same || types.includes("unknown-literal") ? target : null;
  }

  private canBeCast(call: FuncCall, types: readonly ArgType[]): boolean {
    const [type = null, ...others] = types;

    if (types.length === 0 || others.length > 0 || this.findCalledType(call) === null) {
      return false;
    }

    return !isType(type) || !this.overloads.hasExactFunction(call, type);
  }

  private findCalledType(call: FuncCall): CatalogType | null {
    return this.catalog.findNamedType(ast.listNames(call.funcname)) ?? null;
  }

  private resolveCommonType(scope: ExpressionScope, nodes: readonly Node[]): ArgType {
    return this.findCommonType(nodes.map((node) => this.resolveType(scope, node)));
  }

  private resolveIndirectionType(scope: ExpressionScope, body: A_Indirection): ArgType {
    return ast.listSelections(body.indirection).reduce<ArgType>(
      (type, selection) => {
        return isType(type)
          ? this.findSelectedType(this.catalog.findBaseType(type), selection)
          : null;
      },
      this.resolveType(scope, body.arg),
    );
  }

  private findSelectedType(type: CatalogType, selection: Selection): CatalogType | null {
    switch (selection.kind) {
      case "slice":
        return type;
      case "element":
        return this.catalog.toTypeName(type) === "jsonb"
          ? type
          : this.catalog.findElementType(type);
      case "field": {
        const relation = this.catalog.snapshot.relations.get(type.relation);
        const column = relation?.columns.find(({ name }) => name === selection.name);
        return this.catalog.snapshot.types.get(column?.typeOid ?? 0) ?? null;
      }
    }
  }

  private resolveReturningType(
    output: JsonOutput | undefined,
    otherwise: string | undefined,
  ): ArgType {
    return output?.typeName === undefined
      ? this.findBuiltinType(otherwise)
      : this.catalog.findCastType(output.typeName);
  }

  private findConstructedType(
    scope: ExpressionScope,
    inputs: readonly (Node | undefined)[],
  ): "json" | "jsonb" {
    const jsonb = this.findBuiltinType("jsonb");
    return inputs.some((input) => this.resolveType(scope, input) === jsonb) ? "jsonb" : "json";
  }

  findBuiltinType(name: string | undefined): ArgType {
    return this.catalog.findType(["pg_catalog"], name) ?? null;
  }

  private isBuiltinOperator([name, types]: OperatorCheck, names?: readonly Node[]): boolean {
    if (name === null) {
      return false;
    }

    if (!this.catalog.hasUserOperator(name) && this.canCoerceSafely(types)) {
      return true;
    }

    const candidates = this.overloads.listOperators({ names, name, types });
    return this.canCallSafely(candidates, types);
  }

  private canCallSafely(candidates: readonly Overload[], types: readonly ArgType[]): boolean {
    const passed =
      candidates.length > 0 && candidates.every((each) => this.canPassSafely(each, types));

    return isBuiltinOnly(candidates) && (passed || this.canCoerceSafely(types));
  }

  private canPassSafely({ args }: Overload, types: readonly ArgType[]): boolean {
    const targets = args.map((arg) => this.catalog.snapshot.types.get(arg) ?? null);

    const polymorphic = types.filter((_, index) => {
      const target = targets[index];
      return target?.kind === "pseudo" && target.name !== "any";
    });

    const elements = polymorphic.filter(isType).map((type) => {
      const base = this.catalog.findBaseType(type);
      return this.catalog.findElementType(base) ?? base;
    });

    return (
      this.isSharedType(elements) &&
      types.every((type, index) => this.canReachSafely(type, targets[index]))
    );
  }

  private canReachSafely(type: ArgType, target: CatalogType | null): boolean {
    if (type === null) {
      return !this.catalog.snapshot.casts.some(isImplicitUserCast);
    }

    if (type === "unknown-literal") {
      return true;
    }

    const casts = this.listCastRows(type);
    const options = { casts, source: type, implicitOnly: true };
    return this.hasNoUserCasts(target === null ? options : { ...options, target });
  }

  replaceUserCastArms({ types, arms, replacement, target = null }: ReplaceUserCastArmsOptions) {
    const shared = target === null && this.isSharedType(types);
    const common = isType(target) ? target : this.findCombinedType(types);

    return arms.map((arm, index) => {
      const kept = arm.kind === "nullable" || this.canReachSafely(types[index] ?? null, common);
      return shared || kept ? arm : replacement;
    });
  }

  canCombineSafely(types: readonly ArgType[]): boolean {
    const common = this.findCombinedType(types);
    return this.isSharedType(types) || types.every((type) => this.canReachSafely(type, common));
  }

  private findCombinedType(types: readonly ArgType[]): CatalogType | null {
    const common = this.overloads.findCommonType(types);
    return isType(common) ? common : null;
  }

  private isSharedType(types: readonly ArgType[]): boolean {
    const typed = types.filter((type) => type !== "unknown-literal");
    const bases = typed.map((type) => type && this.catalog.resolveBaseTypeOid(type.oid));
    return new Set(bases).size <= 1;
  }

  private canCoerceSafely(types: readonly ArgType[]): boolean {
    return types.every((type) => this.canReachSafely(type, null));
  }

  private canCastSafely(sourceOf: () => ArgType, target: CatalogType | null): boolean {
    if (target === null) {
      return !this.catalog.snapshot.casts.some(isUserCast);
    }

    const casts = this.listCastRows(target);

    if (casts.length === 0) {
      return true;
    }

    const source = sourceOf();
    return isType(source) && this.hasNoUserCasts({ casts, source, target, implicitOnly: false });
  }

  private hasNoUserCasts({ casts, source, target, implicitOnly }: HasNoUserCastsOptions): boolean {
    const sources = new Set(this.catalog.listFamilyOids(source));
    const targets = target === undefined ? null : new Set(this.catalog.listFamilyOids(target));

    const isUserCastBetween = (cast: CastRow) => {
      return (
        isUserCast(cast) &&
        (!implicitOnly || cast.context === "i") &&
        sources.has(cast.sourceType) &&
        (targets === null || targets.has(cast.targetType))
      );
    };

    return !casts.some(isUserCastBetween);
  }

  private isCallOfCastFunction({ call, source, target }: IsCallOfCastFunctionOptions): boolean {
    const [called, ...others] = this.overloads.listFunctions(call, [source]);
    const from = this.catalog.resolveBaseTypeOid(source.oid);

    const isCalled = (cast: CastRow) => {
      return (
        !isUserCast(cast) &&
        cast.sourceType === from &&
        cast.targetType === target.oid &&
        cast.functionOid === called?.row.oid
      );
    };

    return others.length === 0 && this.catalog.findCastRows(from).some(isCalled);
  }

  private canConvert(source: ArgType, target: CatalogType): boolean {
    if (source === null || target.kind === "composite") {
      return false;
    }

    if (source === "unknown-literal") {
      return true;
    }

    const [from, to] = [source, target].map((type) => this.catalog.findBaseType(type));

    const cast = this.catalog.findCastRows(from.oid).find((row) => {
      return row.sourceType === from.oid && row.targetType === to.oid;
    });

    const isRowToText =
      to.category === "S" && (from.kind === "composite" || from.name === "record");
    const hasText = from.category === "S" || to.category === "S";
    const method = cast?.method ?? (hasText ? "i" : "f");
    return from.oid === to.oid || method === "b" || (method === "i" && !isRowToText);
  }

  private listCastRows(type: CatalogType): readonly CastRow[] {
    return this.catalog
      .listFamilyOids(type)
      .filter((oid) => this.catalog.hasUserCast(oid))
      .flatMap((oid) => this.catalog.findCastRows(oid));
  }
}

function isTrusted({ row }: Overload): boolean {
  const isOperator = "leftType" in row;
  const isStrict = isOperator && STRICT_OPERATOR_EXTENSIONS.has(row.extension ?? "");
  return row.oid < FIRST_USER_OID || isStrict;
}

function isBuiltinOnly(candidates: readonly Overload[]): boolean {
  return candidates.every(isTrusted);
}

function findOnlyBuiltin(candidates: readonly Overload[]): Oid | null {
  const [only, ...others] = candidates.filter(isTrusted);
  return others.length === 0 ? (only?.row.oid ?? null) : null;
}

function hasNamedArguments(call: FuncCall): boolean {
  return (call.args ?? []).some((arg) => ast.unwrap(arg, "NamedArgExpr") !== undefined);
}

function listArguments(call: FuncCall): readonly Node[] {
  const ordered = call.agg_within_group
    ? ast.collectNodes(call.agg_order, "SortBy").flatMap((sort) => sort.node ?? [])
    : [];

  return [...(call.args ?? []), ...ordered];
}

function findRowType(scope: ExpressionScope, node: Node | undefined): ArgType {
  const columnRef = ast.unwrap(node, "ColumnRef");
  const origin = scopes.resolveReferenceOrigin(scope, columnRef);
  const table = typeof origin === "object" && origin?.column === 0 ? origin.table : null;
  const named = scope.catalog.findCompositeType(table);

  return named === null && scopes.resolveReference(scope, columnRef).kind === "row"
    ? (scope.catalog.findType(["pg_catalog"], "record") ?? null)
    : named;
}

const VALUE_FUNCTION_TYPES: Readonly<Record<string, string | undefined>> = {
  SVFOP_CURRENT_DATE: "date",
  SVFOP_CURRENT_TIME: "timetz",
  SVFOP_CURRENT_TIMESTAMP: "timestamptz",
  SVFOP_LOCALTIME: "time",
  SVFOP_LOCALTIMESTAMP: "timestamp",
};

const JSON_FUNCTION_TYPES: Readonly<Record<string, string | undefined>> = {
  JSON_EXISTS_OP: "bool",
  JSON_QUERY_OP: "jsonb",
  JSON_VALUE_OP: "text",
};

const BETWEEN_OPERATORS: Readonly<Record<string, readonly string[]>> = {
  AEXPR_BETWEEN: [">=", "<="],
  AEXPR_BETWEEN_SYM: [">=", "<="],
  AEXPR_NOT_BETWEEN: ["<", ">"],
  AEXPR_NOT_BETWEEN_SYM: ["<", ">"],
};

interface ListComparisonsOptions {
  readonly scope: ExpressionScope;
  readonly expression: A_Expr;
  readonly typeOf: TypeOf;
}

function listComparisons({
  scope,
  expression,
  typeOf,
}: ListComparisonsOptions): readonly OperatorCheck[] {
  const kind = String(expression.kind);
  const name = ast.getOperatorName(expression);
  const fields = listFieldPairs(expression);

  if (fields !== null) {
    return fields.map((pair) => [name, pair.map(typeOf)]);
  }

  const left = typeOf(expression.lexpr);
  const right = expression.rexpr;
  const items = (ast.unwrap(right, "List")?.items ?? []).map(typeOf);
  const between = BETWEEN_OPERATORS[kind];

  if (between !== undefined) {
    return between.flatMap((operator) => items.map((item) => [operator, [left, item]] as const));
  }

  switch (kind) {
    case "AEXPR_IN":
      return items.map((item) => [name, [left, item]]);
    case "AEXPR_OP_ANY":
    case "AEXPR_OP_ALL":
      return listElementTypes({ scope, array: right, typeOf }).map((element) => {
        return [name, [left, element]];
      });
    default:
      if (expression.lexpr === undefined) {
        return [[name, [typeOf(right)]]];
      }

      return [[name, [left, typeOf(right)]]];
  }
}

function listFieldPairs({ kind, lexpr, rexpr }: A_Expr): readonly (readonly Node[])[] | null {
  const [left, right] = [lexpr, rexpr].map((side) => ast.unwrap(side, "RowExpr")?.args ?? []);
  const comparesRows =
    kind === "AEXPR_OP" || kind === "AEXPR_DISTINCT" || kind === "AEXPR_NOT_DISTINCT";

  if (!comparesRows || left.length === 0 || left.length !== right.length) {
    return null;
  }

  return left.map((field, index) => [field, right[index]]);
}

interface ListElementTypesOptions {
  readonly scope: ExpressionScope;
  readonly array: Node | undefined;
  readonly typeOf: TypeOf;
}

function listElementTypes({ scope, array, typeOf }: ListElementTypesOptions): readonly ArgType[] {
  const literal = ast.unwrap(array, "A_ArrayExpr");

  if (literal === undefined) {
    const type = typeOf(array);
    return [isType(type) ? scope.catalog.findElementType(type) : null];
  }

  return (literal.elements ?? []).map(typeOf);
}

function isNullTest(expression: A_Expr): boolean {
  return ast.findNullTest({ A_Expr: expression }) !== undefined;
}

function isImplicitUserCast(cast: CastRow): boolean {
  return isUserCast(cast) && cast.context === "i";
}
