import type { A_Expr, FuncCall, Node, ParseResult, TypeCast } from "@pgsql/types";
import {
  type ArgType,
  type ColumnSource,
  type ExpressionScope,
  SourceCache,
  scopes,
} from "./scope";
import { ast } from "./ast";
import { expressionNullability } from "./expr";
import { scopeBuilder } from "./relations";
import {
  FIRST_USER_OID,
  isUserCast,
  type CatalogSnapshotAccessor,
  type CatalogType,
  type CastRow,
  type FunctionRow,
  type OperatorRow,
} from "./catalog";
import type { BuiltinCall, Nullability } from "./rules";
import type { Oid, ResolvedCall } from "./types";

type OverloadRow = FunctionRow | OperatorRow;
type Oids = readonly Oid[];
type CitedNode = A_Expr | FuncCall | TypeCast;

interface CatalogBuiltinResolverOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly params: Oids;
}

type TypeOf = (node: Node | undefined) => ArgType;

interface ResolveOperationTypeOptions {
  readonly scope: ExpressionScope;
  readonly expression: A_Expr;
  readonly name: string;
}

type OperatorCheck = readonly [name: string | null, operands: readonly ArgType[]];

type Resolved = { readonly result: ArgType };

interface ResolveBuiltinFunctionOptions {
  readonly name: string;
  readonly rows: readonly FunctionRow[];
  readonly types: readonly ArgType[];
}

interface Overload {
  readonly row: OverloadRow;
  readonly args: readonly Oid[];
  readonly result: Oid;
  readonly flexible: boolean;
}

interface ResolveOverloadOptions {
  readonly overloads: readonly Overload[];
  readonly types: readonly ArgType[];
  readonly exactTypes: readonly ArgType[];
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
}

export class CatalogBuiltinResolver {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly params: Oids;
  private readonly callTypes = new Map<FuncCall, ArgType>();
  private readonly sourceTypes = new SourceCache<ArgType>();
  private readonly calls = new Map<FuncCall, ResolvedCall>();
  private readonly cited = new Map<CitedNode, readonly BuiltinCall[]>();

  constructor(options: CatalogBuiltinResolverOptions) {
    this.catalog = options.catalog;
    this.params = options.params;
  }

  resolveType(scope: ExpressionScope, node: Node | undefined): ArgType {
    const known = scopes.resolveArgType(scope, node) ?? findRowType(scope, node);

    if (known !== null) {
      return known;
    }

    const param = Number(ast.unwrap(node, "ParamRef")?.number);

    if (param > 0) {
      return this.catalog.snapshot.types.get(this.params[param - 1] ?? 0) ?? null;
    }

    const slot = scopes.findLocated(scope, ast.unwrap(node, "ColumnRef"))?.slot;

    if (typeof slot === "object" && slot !== null) {
      return this.resolveSourceType({ kind: "slot", scope, slot });
    }

    const [defining, defined] = expressionNullability.findDefiningNode(scope, node);

    if (defined !== undefined) {
      return this.resolveType(defining, defined);
    }

    const expression = ast.unwrap(node, "A_Expr");
    const name = ast.getOperatorName(expression);

    if (expression?.kind === "AEXPR_OP" && name !== null) {
      return this.resolveOperationType({ scope, expression, name });
    }

    const commonTyped = ast.unwrap(node, "CoalesceExpr") ?? ast.unwrap(node, "MinMaxExpr");

    if (commonTyped !== undefined) {
      const args = commonTyped.args ?? [];
      return resolveSharedType(args.map((arg) => this.resolveType(scope, arg)));
    }

    const call = ast.unwrap(node, "FuncCall");

    if (call === undefined) {
      return null;
    }

    const knownType = this.callTypes.get(call);

    if (knownType !== undefined) {
      return knownType;
    }

    const type = this.resolveCallType(scope, call);
    this.callTypes.set(call, type);
    return type;
  }

  resolveSourceType(given: ColumnSource | null): ArgType {
    return this.sourceTypes.resolve(given, (source) => this.buildSourceType(source));
  }

  private buildSourceType(source: ColumnSource | null): ArgType {
    switch (source?.kind) {
      case "expression":
        return this.resolveType(source.scope, source.node);
      case "values":
        return resolveSharedType(source.nodes.map((node) => this.resolveType(source.scope, node)));
      case "setop":
        return resolveSharedType(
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

    const ids = comparisons.map(([name, types]) => {
      const rows = filterQualifiedRows({
        names: expression.name,
        rows: this.catalog.findOperatorRows(name ?? ""),
      });

      const overloads = rows
        .filter((row) => (row.leftType === 0) === (types.length === 1))
        .map(toOperatorOverload);

      return this.findBuiltinOverload({
        overloads,
        types,
        exactTypes: resolveExactOperandTypes(types),
      });
    });

    return [...new Set(ids)].map((id) => ({ location: Number(expression.location), id }));
  }

  private resolveCallBuiltins(scope: ExpressionScope, call: FuncCall) {
    const rows = filterQualifiedRows({
      names: call.funcname,
      rows: this.catalog.findFunctionRows(ast.getBuiltinName(call.funcname) ?? ""),
    });

    const types = listArguments(call).map((arg) => this.resolveType(scope, arg));
    const overloads = rows.map(toFunctionOverload);
    const id = this.findBuiltinOverload({ overloads, types, exactTypes: types });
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

    const shadowed = comparisons.some(([name]) => {
      return name === null || this.catalog.hasUserOperator(name);
    });

    const typeOf = shadowed ? resolveFromCatalog : resolveInScope;

    return listComparisons({ scope, expression, typeOf }).every((check) => {
      return this.isBuiltinOperator(check, expression);
    });
  }

  isBuiltinCall(scope: ExpressionScope, call: FuncCall): boolean {
    const name = ast.getBuiltinName(call.funcname) ?? "";
    const shadowed = this.catalog.hasUserFunction(name);

    const types = listArguments(call).map((arg) => {
      return shadowed ? this.resolveType(scope, arg) : scopes.resolveArgType(scope, arg);
    });

    const coerced = types.every((type) => this.canCoerceSafely(type));

    if (!shadowed) {
      return coerced;
    }

    const rows = filterQualifiedRows({
      names: call.funcname,
      rows: this.catalog.findFunctionRows(name),
    });

    return coerced && this.resolveBuiltinFunction({ name, rows, types }) !== null;
  }

  isBuiltinCast(scope: ExpressionScope, cast: TypeCast): boolean {
    const { arg } = cast;

    if (scopes.resolveArgType(scope, arg) === "unknown-literal") {
      return true;
    }

    const target = this.catalog.findCastType(cast.typeName);
    return this.canCastSafely(() => this.resolveType(scope, arg), target);
  }

  isFunctionCast(scope: ExpressionScope, call: FuncCall): boolean {
    const { catalog } = this;
    const names = ast.listNames(call.funcname);
    const [arg, ...rest] = call.args ?? [];

    if (
      !this.catalog.isTypeName(names.at(-1) ?? "") ||
      rest.length > 0 ||
      ast.hasAggregateSyntax(call)
    ) {
      return false;
    }

    const target = catalog.findNamedType(names);
    const source = this.resolveType(scope, arg);

    if (target === undefined || !isType(source)) {
      return false;
    }

    const rows = catalog.findFunctionRows(names.at(-1) ?? "");
    const overloads = rows.filter((row) => catalog.isOnSearchPath(row)).map(toFunctionOverload);
    const exact = overloads.some((overload) => isSameSignature(overload, [source.oid]));
    return !exact && this.canRelabel(source, target);
  }

  findOnlyExtension(name: string): string | null {
    const rows = this.catalog.findFunctionRows(name);
    const [only, ...others] = rows.filter((row) => this.catalog.isOnSearchPath(row));
    return only !== undefined && others.length === 0 ? only.extension : null;
  }

  private resolveOperationType({ scope, expression, name }: ResolveOperationTypeOptions): ArgType {
    const rows = filterQualifiedRows({
      names: expression.name,
      rows: this.catalog.findOperatorRows(name),
    });

    const sides = [expression.lexpr, expression.rexpr]
      .filter((side) => side !== undefined)
      .map((side) => this.resolveType(scope, side));

    return this.resolveBuiltinOperator(rows, sides)?.result ?? null;
  }

  private resolveCallType(scope: ExpressionScope, call: FuncCall): ArgType {
    const callee = ast.getBuiltinName(call.funcname);

    if (callee === null) {
      return null;
    }

    const rows = filterQualifiedRows({
      names: call.funcname,
      rows: this.catalog.findFunctionRows(callee),
    });

    const args = (call.args ?? []).map((arg) => {
      return this.resolveType(scope, arg);
    });

    return this.resolveBuiltinFunction({ name: callee, rows, types: args })?.result ?? null;
  }

  private isBuiltinOperator([name, types]: OperatorCheck, expression: A_Expr): boolean {
    const coerced = types.every((type) => this.canCoerceSafely(type));

    if (name === null) {
      return false;
    }

    if (!this.catalog.hasUserOperator(name)) {
      return coerced;
    }

    const rows = filterQualifiedRows({
      names: expression.name,
      rows: this.catalog.findOperatorRows(name),
    });

    return coerced && this.resolveBuiltinOperator(rows, types) !== null;
  }

  private resolveBuiltinOperator(
    rows: readonly OperatorRow[],
    types: readonly ArgType[],
  ): Resolved | null {
    if (types.length === 0 || types.length > 2) {
      return null;
    }

    const prefix = types.length === 1;

    const overloads = rows.filter((row) => (row.leftType === 0) === prefix).map(toOperatorOverload);

    return this.resolveOverload({
      overloads,
      types,
      exactTypes: resolveExactOperandTypes(types),
    });
  }

  private resolveBuiltinFunction({
    name,
    rows,
    types,
  }: ResolveBuiltinFunctionOptions): Resolved | null {
    const overloads = rows.map(toFunctionOverload);
    const resolved = this.resolveOverload({ overloads, types, exactTypes: types });
    const exact = toResolvableTypes(types)?.map((type) => type.oid);

    const matched =
      exact !== undefined && overloads.some((overload) => isSameSignature(overload, exact));

    const mayCast = types.length === 1 && !matched && this.catalog.isTypeName(name);
    return mayCast ? null : resolved;
  }

  private resolveOverload({
    overloads,
    types,
    exactTypes,
  }: ResolveOverloadOptions): Resolved | null {
    const candidates = overloads.filter(({ row }) => this.catalog.isOnSearchPath(row));
    const known = toResolvableTypes(exactTypes);
    const oids = known?.map((type) => type.oid) ?? null;
    const exact = candidates.filter((overload) => oids !== null && isSameSignature(overload, oids));

    const competing = candidates.filter(
      (overload) => overload.flexible || exact.includes(overload),
    );

    if (exact.length > 0) {
      return this.resolveExactOverload(exact, competing);
    }

    const typed = types.every(
      (type) => type === "unknown-literal" || toResolvableTypes([type]) !== null,
    );

    if (!typed) {
      return null;
    }

    const reachable = candidates.filter((overload) => this.canTake(overload, types));

    if (reachable.some(({ row }) => !isBuiltinRow(row))) {
      return null;
    }

    const [result, ...others] = new Set(reachable.map((overload) => overload.result));
    const unique = result !== undefined && others.length === 0;
    return { result: unique ? this.catalog.findResultType(result) : null };
  }

  private resolveExactOverload(exact: readonly Overload[], competing: readonly Overload[]) {
    const hidden = competing.some(({ row }) => {
      return !isBuiltinRow(row) && this.catalog.isBeforeCatalog(row.schema);
    });

    const builtin = exact.find(({ row }) => isBuiltinRow(row));

    if (hidden || builtin === undefined) {
      return null;
    }

    return { result: this.catalog.findResultType(builtin.result) };
  }

  private findBuiltinOverload({ overloads, types, exactTypes }: ResolveOverloadOptions) {
    const builtin = overloads.filter(({ row }) => isBuiltinRow(row));
    const oids = toResolvableTypes(exactTypes)?.map((type) => type.oid);
    const exact = builtin.find((overload) => oids !== undefined && isSameSignature(overload, oids));
    const [only, ...others] = builtin.filter((overload) => this.canTake(overload, types));
    const unique = others.length === 0 ? only : undefined;
    return (exact ?? unique)?.row.oid ?? null;
  }

  private canTake(overload: Overload, types: readonly ArgType[]): boolean {
    if (overload.flexible) {
      return true;
    }

    return (
      overload.args.length === types.length &&
      overload.args.every((arg, index) => this.canReach(types[index] ?? null, arg))
    );
  }

  private canReach(source: ArgType, target: Oid): boolean {
    if (!isType(source) || source.oid === target) {
      return true;
    }

    const type = this.catalog.snapshot.types.get(target);

    if (type === undefined || type.kind === "pseudo") {
      return true;
    }

    if (type.kind === "composite" && source.name === "record") {
      return true;
    }

    if (type.kind === "domain") {
      return this.canReach(source, type.domainBase);
    }

    const casts = this.catalog.findCastRows(source.oid);
    const reachesElement = this.canReachElement(source, type);

    const implicit = casts.some((cast) => {
      return cast.sourceType === source.oid && cast.targetType === target && cast.context === "i";
    });

    return implicit || reachesElement;
  }

  private canReachElement(source: CatalogType, target: CatalogType): boolean {
    const element = this.catalog.snapshot.types.get(source.element);
    return element !== undefined && target.element !== 0 && this.canReach(element, target.element);
  }

  replaceUserCastArms({ types, arms, replacement }: ReplaceUserCastArmsOptions) {
    const typed = types.filter((type) => type !== "unknown-literal");
    const shared = new Set(typed.map((type) => type?.oid)).size <= 1;

    return arms.map((arm, index) => {
      const kept = arm.kind === "nullable" || this.canCoerceSafely(types[index] ?? null);
      return shared || kept ? arm : replacement;
    });
  }

  private canCoerceSafely(type: ArgType): boolean {
    return (
      !isType(type) ||
      hasNoUserCasts({ casts: this.listCastRows(type), source: type, implicitOnly: true })
    );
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
    return isType(source) && hasNoUserCasts({ casts, source, target, implicitOnly: false });
  }

  private canRelabel(source: CatalogType, target: CatalogType): boolean {
    const base = this.catalog.resolveBaseTypeOid(target.oid);
    const casts = this.catalog.findCastRows(source.oid);

    const isBinaryCast = (cast: CastRow) => {
      return cast.sourceType === source.oid && cast.targetType === base && cast.method === "b";
    };

    return source.oid === base || casts.some(isBinaryCast);
  }

  private listCastRows(type: CatalogType): readonly CastRow[] {
    return listFamilyOids(type)
      .filter((oid) => this.catalog.hasUserCast(oid))
      .flatMap((oid) => this.catalog.findCastRows(oid));
  }
}

function listArguments(call: FuncCall): readonly Node[] {
  const ordered = call.agg_within_group
    ? ast.collectNodes(call.agg_order, "SortBy").flatMap((sort) => sort.node ?? [])
    : [];

  return [...(call.args ?? []), ...ordered];
}

function isType(type: ArgType): type is CatalogType {
  return type !== null && type !== "unknown-literal";
}

function isBuiltinRow(row: OverloadRow): boolean {
  return row.oid < FIRST_USER_OID;
}

function isResolvable(type: CatalogType) {
  return type.kind === "composite" || (type.oid < FIRST_USER_OID && type.kind !== "domain");
}

function listFamilyOids(type: CatalogType): Oids {
  return [type.oid, type.domainBase, type.element].filter((oid) => oid !== 0);
}

interface HasNoUserCastsOptions {
  readonly casts: readonly CastRow[];
  readonly source: CatalogType;
  readonly target?: CatalogType;
  readonly implicitOnly: boolean;
}

function hasNoUserCasts({ casts, source, target, implicitOnly }: HasNoUserCastsOptions): boolean {
  const sources = new Set(listFamilyOids(source));
  const targets = target === undefined ? null : new Set(listFamilyOids(target));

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

function isSameSignature(overload: Overload, oids: readonly Oid[]): boolean {
  return overload.args.length === oids.length && overload.args.every((arg, i) => arg === oids[i]);
}

function toResolvableTypes(types: readonly ArgType[]): readonly CatalogType[] | null {
  return types.every(isType) && types.every(isResolvable) ? types : null;
}

function resolveExactOperandTypes(types: readonly ArgType[]): readonly ArgType[] {
  const known = types.find(isType);
  const binary = types.length === 2;
  return types.map((type) => (binary && type === "unknown-literal" ? (known ?? type) : type));
}

function toOperatorOverload(row: OperatorRow): Overload {
  const args = [row.leftType, row.rightType].filter((oid) => oid !== 0);
  return { row, args, result: row.resultType, flexible: false };
}

function toFunctionOverload(row: FunctionRow): Overload {
  const flexible = row.variadicType !== 0 || row.defaultCount !== 0;
  return { row, args: row.argTypes, result: row.resultType, flexible };
}

interface FilterQualifiedRowsOptions<Row extends OverloadRow> {
  readonly names: readonly Node[] | undefined;
  readonly rows: readonly Row[];
}

function filterQualifiedRows<Row extends OverloadRow>(options: FilterQualifiedRowsOptions<Row>) {
  const { names, rows } = options;
  const qualified = ast.listNames(names).length > 1;
  return qualified ? rows.filter((row) => row.schema === "pg_catalog") : rows;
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

function resolveSharedType(types: readonly ArgType[]): ArgType {
  const typed = types.filter((type) => type !== "unknown-literal");
  const [first = null] = typed;

  const isShared = typed.every((type) => {
    return isType(type) && type.kind !== "domain" && type.oid === first?.oid;
  });

  return isShared ? first : null;
}

function findElementType(scope: ExpressionScope, type: ArgType): ArgType {
  return isType(type) ? (scope.snapshot.types.get(type.element) ?? null) : null;
}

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

interface ListElementTypesOptions {
  readonly scope: ExpressionScope;
  readonly array: Node | undefined;
  readonly typeOf: TypeOf;
}

function listElementTypes({ scope, array, typeOf }: ListElementTypesOptions): readonly ArgType[] {
  const literal = ast.unwrap(array, "A_ArrayExpr");

  if (literal === undefined) {
    return [findElementType(scope, typeOf(array))];
  }

  return (literal.elements ?? []).map(typeOf);
}

function isNullTest(expression: A_Expr): boolean {
  const sides = [expression.lexpr, expression.rexpr];
  return isDistinctTest(expression) && sides.some((side) => ast.isNullConstant(side));
}

function isDistinctTest(expression: A_Expr): boolean {
  switch (expression.kind) {
    case "AEXPR_DISTINCT":
    case "AEXPR_NOT_DISTINCT":
      return true;
    default:
      return false;
  }
}
