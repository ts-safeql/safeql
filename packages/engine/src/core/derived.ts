import { aggregates } from "./aggregates";
import type { A_Expr, ColumnRef, FuncCall, Node, TypeCast, TypeName } from "@pgsql/types";
import { ast, type NodeHandlers } from "./ast";
import {
  type Constant,
  type TypedExpression,
  listTargetExpressions,
  canHoldJsonb,
  constantLiterals,
  expressionNullability,
  isNullableJsonbCast,
} from "./expr";
import { callRules, isArrayArgument, isArrayValued } from "./calls";
import { findConstructorName } from "./json-paths";
import {
  type ColumnSource,
  type ExpressionScope,
  type DerivedNullability,
  SourceCache,
  isType,
  scopes,
} from "./scope";
import { scopeBuilder } from "./relations";
import {
  type NullClass,
  type Nullability,
  LITERAL,
  USER_CAST,
  UNPROVEN,
  toElementNullability,
  buildNullable,
  buildNonnull,
  buildCitedNonnull,
} from "./rules";
import type { ArrayElementPolicy, Oid } from "./types";
import type { CatalogType } from "./catalog";
import type { SqlType } from "../render/render";
import type { CheckedTypeResolver } from "./checks";
import type { JsonShapeBuilder } from "./json";
import type { StoredColumn } from "./catalog";

export type DerivedSource =
  | {
      readonly kind: "expression";
      readonly scope: ExpressionScope;
      readonly node: Node | undefined;
    }
  | { readonly kind: "setop"; readonly scope: ExpressionScope; readonly index: number }
  | { readonly kind: "values"; readonly scope: ExpressionScope; readonly nodes: readonly Node[] }
  | { readonly kind: "elements"; readonly scope: ExpressionScope; readonly array: Node }
  | {
      readonly kind: "recursive";
      readonly scope: ExpressionScope;
      readonly anchor: readonly (ColumnSource | null)[];
      readonly step: (bound: readonly (ColumnSource | null)[]) => readonly (ColumnSource | null)[];
      readonly index: number;
    };

interface ResolveArrayDepthOptions {
  readonly scope: ExpressionScope;
  readonly source: ColumnSource | null;
  readonly node: Node | undefined;
}

interface ResolveOutputTypeOptions {
  readonly scope: ExpressionScope;
  readonly source: ColumnSource | null;
  readonly node: Node | undefined;
  readonly described: SqlType;
  readonly depth: number;
}

interface ResolveSetOperationColumnOptions {
  readonly scope: ExpressionScope;
  readonly index: number;
  readonly type: SqlType;
}

type RecursiveSource = Extract<DerivedSource, { kind: "recursive" }>;

interface RecursiveColumn {
  readonly nullability: Nullability;
  readonly elements: Nullability;
  readonly depth: Depth;
}

type ResolveRecursiveColumns = (source: RecursiveSource) => readonly RecursiveColumn[];

type Elements = (scope: ExpressionScope, node: Node | undefined) => Nullability;

type ElementRules = NodeHandlers<ExpressionScope, Nullability>;

interface MergeElementsOptions {
  readonly scope: ExpressionScope;
  readonly nodes: readonly Node[];
  readonly each: Elements;
  readonly replacement?: Nullability;
}

type Constants = readonly Constant[] | null;

interface DerivedNullabilityResolverOptions {
  readonly policy: ArrayElementPolicy;
  readonly checked: CheckedTypeResolver;
  readonly shapes: JsonShapeBuilder;
}

interface ArmColumn {
  readonly nullability: Nullability;
  readonly literals: readonly SqlType[] | null;
}

export class DerivedNullabilityResolver implements DerivedNullability {
  private readonly known = new WeakMap<DerivedSource, Nullability>();
  private readonly solved = new WeakMap<object, readonly RecursiveColumn[]>();
  private readonly sourceConstants = new SourceCache<Constants>();
  private readonly sourceElements = new SourceCache<Nullability>();
  private readonly checked: CheckedTypeResolver;
  private readonly shapes: JsonShapeBuilder;
  private readonly declared: Nullability;
  private readonly depths: ArrayDepthResolver;
  private readonly elements: ElementRules;

  constructor({ policy, checked, shapes }: DerivedNullabilityResolverOptions) {
    this.checked = checked;
    this.shapes = shapes;
    this.declared = toElementNullability(policy);
    this.depths = new ArrayDepthResolver((source) => this.resolveRecursiveColumns(source));
    this.elements = this.buildElementRules();
  }

  resolve(source: DerivedSource): Nullability {
    const known = this.known.get(source);

    if (known !== undefined) {
      return known;
    }

    this.known.set(source, UNPROVEN);
    const found = this.buildNullability(source);
    this.known.set(source, found);
    return found;
  }

  listOutputSources(scope: ExpressionScope): readonly (ColumnSource | null)[] {
    const output = scopeBuilder.buildOutputColumns(scope);
    return output.complete ? output.columns.map((found) => found.source) : [];
  }

  resolveOutputType({ scope, source, node, described, depth }: ResolveOutputTypeOptions): SqlType {
    const traced = source ?? { kind: "expression", scope, node };

    if (described.kind !== "array") {
      return findCarriedLiteral(this.collectSourceConstants(traced), described) ?? described;
    }

    const constants = this.collectElementConstants(traced);
    const element = findCarriedLiteral(constants, described.element) ?? described.element;
    const elements = this.resolveSourceElements(traced);
    return buildNestedArray({ ...described, element, elements }, depth);
  }

  resolveSourceDepth(scope: ExpressionScope, source: ColumnSource | null): Depth {
    return this.depths.resolveSourceDepth(scope, source);
  }

  listKeyReadInputs(scope: ExpressionScope, expression: A_Expr): readonly Nullability[] | null {
    return this.shapes.listKeyReadInputs(scope, expression);
  }

  resolveArrayDepth({ scope, source, node }: ResolveArrayDepthOptions): number {
    const traced = source ?? { kind: "expression", scope, node };
    return this.resolveSourceDepth(scope, traced) ?? 1;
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
          inputs: source.scope.builtins.replaceUserCastArms({
            types: source.nodes.map((node) => {
              return source.scope.builtins.resolveType(source.scope, node);
            }),
            arms: source.nodes.map((node) => resolveNodeNullability(source.scope, node)),
            replacement: USER_CAST,
          }),
        });
      case "elements":
        return this.resolveElements(source.scope, source.array);
      case "recursive":
        return this.resolveRecursive(source);
    }
  }

  private resolveRecursive(source: RecursiveSource) {
    return this.resolveRecursiveColumns(source)[source.index]?.nullability ?? UNPROVEN;
  }

  private resolveRecursiveColumns(source: RecursiveSource): readonly RecursiveColumn[] {
    const { scope, anchor } = source;
    const known = this.solved.get(anchor);

    if (known !== undefined) {
      return known;
    }

    const types = anchor.map((found) => scope.builtins.resolveSourceType(found));
    const typeOids = types.map((type) => (isType(type) ? type.oid : undefined));

    const resolveAll = (sources: readonly (ColumnSource | null)[]) => {
      return sources.map((found) => ({
        nullability: scopes.resolveSourceNullability(scope, found),
        elements: this.resolveSourceElements(found),
        depth: this.depths.resolveSourceDepth(scope, found),
      }));
    };

    const solution = runRecursiveSteps(resolveAll(anchor), (bound) => {
      const stepped = source.step(
        bound.map((column, index) => ({ kind: "known", ...column, typeOid: typeOids[index] })),
      );

      return resolveAll(stepped).map((column, index) => {
        const [nullability = UNPROVEN] = scope.builtins.replaceUserCastArms({
          types: [scope.builtins.resolveSourceType(stepped[index] ?? null)],
          arms: [column.nullability],
          replacement: USER_CAST,
          target: types[index],
        });

        return { ...column, nullability };
      });
    });

    this.solved.set(anchor, solution);
    return solution;
  }

  private collectNodeConstants(scope: ExpressionScope, node: Node | undefined): Constants {
    const [kind, body] = ast.getEntry(node);

    switch (kind) {
      case "ColumnRef":
        return this.collectSourceConstants(findReferencedSource(scope, body));
      case "SubLink":
        return body.subLinkType === "EXPR_SUBLINK"
          ? this.collectSourceConstants(scopeBuilder.findSubqueryColumn(scope, body).source)
          : null;
      case "FuncCall": {
        const source = scopeBuilder.resolveFunctionSource(scope, body);
        return source?.kind === "elements" ? this.collectSourceConstants(source) : null;
      }
      default:
        return constantLiterals.collectConstants(scope.catalog, node);
    }
  }

  private collectElementConstants(source: ColumnSource | null): Constants {
    if (source?.kind !== "expression") {
      return null;
    }

    const { scope, node } = source;
    const [kind, body] = ast.getEntry(node);

    switch (kind) {
      case "ColumnRef":
        return this.collectElementConstants(findReferencedSource(scope, body));
      case "SubLink":
        return body.subLinkType === "EXPR_SUBLINK"
          ? this.collectElementConstants(scopeBuilder.findSubqueryColumn(scope, body).source)
          : null;
      case "A_ArrayExpr":
        return mergeConstants(
          (body.elements ?? []).map((item) => {
            return ast.unwrap(item, "A_ArrayExpr") === undefined
              ? this.collectNodeConstants(scope, item)
              : this.collectElementConstants({ kind: "expression", scope, node: item });
          }),
        );
      default:
        return null;
    }
  }

  private collectArmConstants(scope: ExpressionScope, index: number): Constants {
    const arms = (["larg", "rarg"] as const).map((key) => scopes.findArmScope(scope, key));

    return mergeConstants(
      arms.map((arm) => {
        if (arm === undefined) {
          return null;
        }

        return this.collectSourceConstants(this.listOutputSources(arm)[index] ?? null);
      }),
    );
  }

  private collectSourceConstants(given: ColumnSource | null): Constants {
    return this.sourceConstants.resolve(given, (source) => this.buildSourceConstants(source));
  }

  private buildSourceConstants(source: ColumnSource | null): Constants {
    switch (source?.kind) {
      case "expression":
        return this.collectNodeConstants(source.scope, source.node);
      case "values":
        return mergeConstants(
          source.nodes.map((node) => this.collectNodeConstants(source.scope, node)),
        );
      case "setop":
        return this.collectArmConstants(source.scope, source.index);
      case "elements":
        return this.collectElementConstants({
          kind: "expression",
          scope: source.scope,
          node: source.array,
        });
      default:
        return null;
    }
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
      inputs: scope.builtins.replaceUserCastArms({
        types: this.listArmSources(scope, index).map((source) => {
          return scope.builtins.resolveSourceType(source);
        }),
        arms: arms.map((arm) => arm.nullability),
        replacement: USER_CAST,
      }),
    });

    if (!literals.every((list) => list !== null)) {
      return { nullability, literals: null };
    }

    return { nullability, literals: filterDistinctLiterals(literals.flat()) };
  }

  private resolveLeafColumn({ scope: arm, index, type }: ResolveSetOperationColumnOptions) {
    const expression = listTargetExpressions(arm.query)[index];
    const constants = constantLiterals.collectConstants(arm.catalog, expression);

    if (constants !== null) {
      const constant = constantLiterals.buildTypedConstants(constants, type);
      const nullability = scopes.findGroupingNull(arm, expression) ?? constant.nullability;
      return { nullability, literals: collectLiterals(constants, constant) };
    }

    const source = this.listOutputSources(arm)[index];

    const nullability =
      source === undefined
        ? resolveNodeNullability(arm, expression)
        : scopes.resolveSourceNullability(arm, source);

    const stored = findStoredColumn(source);
    const narrowed = stored === null ? type : this.checked.resolveStored(stored, type);
    return { nullability, literals: listLiterals(narrowed) };
  }

  private resolveElements(scope: ExpressionScope, node: Node | undefined): Nullability {
    const elements = ast.findHandler(this.elements, node);
    return elements === undefined ? this.declared : elements(scope);
  }

  resolveSourceElements(given: ColumnSource | null): Nullability {
    return this.sourceElements.resolve(given, (found) => this.buildSourceElements(found));
  }

  private buildSourceElements(found: ColumnSource | null): Nullability {
    switch (found?.kind) {
      case "expression":
        return this.resolveElements(found.scope, found.node);
      case "values":
        return this.mergeElements({
          scope: found.scope,
          nodes: found.nodes,
          each: (scope, node) => this.resolveElements(scope, node),
        });
      case "setop":
        return this.resolveArmElements(found.scope, found.index);
      case "recursive":
        return this.resolveRecursiveColumns(found)[found.index]?.elements ?? this.declared;
      case "known":
        return found.elements ?? this.declared;
      default:
        return this.declared;
    }
  }

  private listArmSources(scope: ExpressionScope, index: number): readonly (ColumnSource | null)[] {
    return (["larg", "rarg"] as const).map((key) => {
      const arm = scopes.findArmScope(scope, key);
      return arm === undefined ? null : (this.listOutputSources(arm)[index] ?? null);
    });
  }

  private resolveArmElements(scope: ExpressionScope, index: number): Nullability {
    const sources = this.listArmSources(scope, index);

    return mergeItems(
      scope.builtins.replaceUserCastArms({
        types: sources.map((source) => scope.builtins.resolveSourceType(source)),
        arms: sources.map((source) => this.resolveSourceElements(source)),
        replacement: this.declared,
      }),
    );
  }

  private resolveItem(scope: ExpressionScope, node: Node | undefined): Nullability {
    if (isArrayValued(scope, node)) {
      return this.resolveElements(scope, node);
    }

    return expressionNullability.resolveNullability(scope, node);
  }

  private mergeElements({ scope, nodes, each, replacement }: MergeElementsOptions) {
    return mergeItems(
      scope.builtins.replaceUserCastArms({
        types: nodes.map((node) => scope.builtins.resolveType(scope, node)),
        arms: nodes.map((node) => each(scope, node)),
        replacement: replacement ?? this.declared,
      }),
    );
  }

  private buildElementRules(): ElementRules {
    const resolveItem: Elements = (scope, node) => this.resolveItem(scope, node);
    const resolveElements: Elements = (scope, node) => this.resolveElements(scope, node);

    return {
      A_ArrayExpr: (scope, body) => {
        return this.mergeElements({
          scope,
          nodes: body.elements ?? [],
          each: resolveItem,
          replacement: UNPROVEN,
        });
      },
      CoalesceExpr: (scope, body) => {
        return this.mergeElements({ scope, nodes: body.args ?? [], each: resolveElements });
      },
      MinMaxExpr: (scope, body) => {
        return this.mergeElements({ scope, nodes: body.args ?? [], each: resolveElements });
      },
      CaseExpr: (scope, body) => {
        return this.mergeElements({
          scope,
          nodes: ast.listCaseResults(body),
          each: resolveElements,
        });
      },
      CollateClause: (scope, body) => this.resolveElements(scope, body.arg),
      A_Indirection: (scope, body) => {
        const [first, ...others] = ast.listSelections(body.indirection);
        const sliced = first?.kind === "slice" && others.length === 0;
        return sliced ? this.resolveElements(scope, body.arg) : this.declared;
      },
      TypeCast: (scope, cast) => {
        const { arg, typeName } = cast;
        const text = ast.getStringConstant(arg);

        if (text !== null) {
          return resolveLiteralElements(text, this.declared);
        }

        const array = ast.unwrap(arg, "A_ArrayExpr");

        if (array === undefined) {
          if (canCastJsonNulls(scope, cast)) {
            return buildNullable("jsonb-scalar-cast-can-be-null");
          }

          if (canCastInfiniteElements(scope, cast)) {
            return buildNullable("time-of-infinite-timestamp-can-be-null");
          }

          const built = scope.builtins.isBuiltinCast(scope, cast);
          const nested = this.depths.resolveDepth(scope, arg) !== 0;
          return built && nested ? this.resolveElements(scope, arg) : this.declared;
        }

        const scalar = buildElementTypeName(scope, typeName);
        const arrayBounds = typeName?.arrayBounds ?? [];

        const items = (array.elements ?? []).map((node) => ({
          TypeCast: {
            arg: node,
            location: array?.location,
            typeName: isArrayValued(scope, node) ? { ...scalar, arrayBounds } : scalar,
          },
        }));

        return this.mergeElements({ scope, nodes: items, each: resolveItem });
      },
      SubLink: (scope, sublink) => {
        const { inner, source } = scopeBuilder.findSubqueryColumn(scope, sublink);

        if (sublink.subLinkType !== "ARRAY_SUBLINK") {
          return this.resolveSourceElements(source);
        }

        return this.depths.resolveItemDepth(inner, source) !== 0
          ? this.resolveSourceElements(source)
          : scopes.resolveSourceNullability(inner, source);
      },
      FuncCall: (scope, call) => {
        const name = ast.getBuiltinName(call.funcname);
        const args = call.args ?? [];
        const [first] = args;

        if (!scope.builtins.isBuiltinCall(scope, call)) {
          return this.declared;
        }

        if (name === "array_agg" && this.depths.resolveDepth(scope, first) !== 0) {
          return this.resolveElements(scope, first);
        }

        if (name === "array_agg") {
          return aggregates.resolveAggregatedElements(scope, call) ?? this.declared;
        }

        if (name === "array_cat") {
          return this.mergeElements({ scope, nodes: args, each: resolveElements });
        }

        if (isNonnullElements(name, args) || isNullRemoval(scope, call)) {
          return buildCitedNonnull(
            "array-function-elements-never-null",
            scope.builtins.listCallBuiltins(scope, call),
          );
        }

        const { arrays, items } = listElementSources(scope, call);

        if (arrays.length + items.length > 0) {
          return mergeItems([
            this.mergeElements({ scope, nodes: arrays, each: resolveElements }),
            this.mergeElements({ scope, nodes: items, each: resolveItem }),
          ]);
        }

        return UNPROVEN;
      },
      A_Const: (_, body) => resolveLiteralElements(body.sval?.sval ?? "{}", this.declared),
      A_Expr: (scope, body) => {
        const call = callRules.findArrayConcatCall(scope, body);

        if (call !== undefined) {
          return this.resolveElements(scope, { FuncCall: call });
        }

        if (!scope.builtins.isBuiltinOperation(scope, body)) {
          return this.declared;
        }

        return body.kind === "AEXPR_NULLIF" ? this.resolveElements(scope, body.lexpr) : UNPROVEN;
      },
      ColumnRef: (scope, body) => {
        const slot = scopes.findLocated(scope, body)?.slot;
        const found = typeof slot === "object" && slot !== null;
        return this.resolveSourceElements(found ? { kind: "slot", scope, slot } : null);
      },
    };
  }
}

interface DepthContext {
  readonly scope: ExpressionScope;
  readonly node: Node | undefined;
}

type Depth = number | null;

type DepthRules = NodeHandlers<DepthContext, Depth>;

interface ResolveArmDepthOptions {
  readonly scope: ExpressionScope;
  readonly key: "larg" | "rarg";
  readonly index: number;
}

class ArrayDepthResolver {
  private readonly rules: DepthRules = this.buildDepthRules();
  private readonly sourceDepths = new SourceCache<Depth>();

  constructor(private readonly resolveRecursiveColumns: ResolveRecursiveColumns) {}

  resolveSourceDepth(scope: ExpressionScope, given: ColumnSource | null): Depth {
    return this.sourceDepths.resolve(given, (source) => this.buildSourceDepth(scope, source));
  }

  private buildSourceDepth(scope: ExpressionScope, source: ColumnSource | null): Depth {
    switch (source?.kind) {
      case "expression":
        return this.resolveDepth(source.scope, source.node);
      case "values":
        return this.mergeNodeDepths(source.scope, source.nodes);
      case "setop":
        return mergeDepths(
          (["larg", "rarg"] as const).map((key) => {
            return this.resolveArmDepth({ scope: source.scope, key, index: source.index });
          }),
        );
      case "stored":
        return resolveOidDepth(scope, source.column.typeOid);
      case "recursive":
        return this.resolveRecursiveColumns(source)[source.index]?.depth ?? null;
      case "known":
        return source.depth === undefined && source.typeOid !== undefined
          ? resolveOidDepth(scope, source.typeOid)
          : (source.depth ?? null);
      case "elements":
        return 0;
      default:
        return null;
    }
  }

  resolveDepth(scope: ExpressionScope, node: Node | undefined): Depth {
    const rule = ast.findHandler(this.rules, node);
    return rule === undefined ? 0 : rule({ scope, node });
  }

  resolveItemDepth(scope: ExpressionScope, source: ColumnSource | null): Depth {
    const type = scope.builtins.resolveSourceType(source);
    const isDomain = isType(type) && type.kind === "domain";
    return isDomain ? 0 : this.resolveSourceDepth(scope, source);
  }

  private resolveCastDepth(scope: ExpressionScope, cast: TypeCast): Depth {
    const array = ast.unwrap(cast.arg, "A_ArrayExpr");

    if (array === undefined) {
      return scope.builtins.isBuiltinCast(scope, cast) ? this.resolveDepth(scope, cast.arg) : 1;
    }

    const items = (array.elements ?? []).map((arg) => {
      return isArrayValued(scope, arg)
        ? this.resolveCastDepth(scope, { ...cast, arg })
        : this.resolveItemDepth(scope, { kind: "expression", scope, node: arg });
    });

    return addLevel(mergeDepths(items));
  }

  private mergeNodeDepths(scope: ExpressionScope, nodes: readonly (Node | undefined)[]) {
    return mergeDepths(nodes.map((node) => this.resolveDepth(scope, node)));
  }

  private resolveArmDepth({ scope, key, index }: ResolveArmDepthOptions): Depth {
    const arm = scopes.findArmScope(scope, key);

    if (arm === undefined) {
      return null;
    }

    const output = scopeBuilder.buildOutputColumns(arm);

    return output.complete
      ? this.resolveSourceDepth(scope, output.columns[index]?.source ?? null)
      : null;
  }

  private buildDepthRules(): DepthRules {
    return {
      A_ArrayExpr: ({ scope }, body) => {
        const items = (body.elements ?? []).map((node) => {
          return this.resolveItemDepth(scope, { kind: "expression", scope, node });
        });

        return addLevel(mergeDepths(items));
      },
      CoalesceExpr: ({ scope }, body) => this.mergeNodeDepths(scope, body.args ?? []),
      MinMaxExpr: ({ scope }, body) => this.mergeNodeDepths(scope, body.args ?? []),
      CollateClause: ({ scope }, body) => this.resolveDepth(scope, body.arg),
      CaseExpr: ({ scope }, body) => {
        const arms = (body.args ?? []).map((arm) => ast.unwrap(arm, "CaseWhen")?.result);
        return this.mergeNodeDepths(scope, [...arms, body.defresult]);
      },
      SubLink: ({ scope }, body) => {
        switch (body.subLinkType) {
          case "ARRAY_SUBLINK": {
            const { inner, source } = scopeBuilder.findSubqueryColumn(scope, body);
            return addLevel(this.resolveItemDepth(inner, source));
          }
          case "EXPR_SUBLINK": {
            const { inner, source } = scopeBuilder.findSubqueryColumn(scope, body);
            return this.resolveSourceDepth(inner, source);
          }
          default:
            return 0;
        }
      },
      FuncCall: ({ scope, node }, body) => {
        const name = ast.getBuiltinName(body.funcname);
        const args = body.args ?? [];
        const builtin = scope.builtins.isBuiltinCall(scope, body);

        if (builtin && name === "array_agg" && args.length === 1) {
          return addLevel(this.mergeNodeDepths(scope, args));
        }

        if (builtin && name === "array_fill") {
          const [, dimensions] = args;
          return ast.unwrap(dimensions, "A_ArrayExpr")?.elements?.length ?? null;
        }

        if (builtin && COMBINERS.has(name)) {
          return findDeepest(args.map((arg) => this.resolveDepth(scope, arg)));
        }

        const { arrays } = listElementSources(scope, body);

        if (builtin && arrays.length > 0) {
          return this.mergeNodeDepths(scope, arrays) ?? resolveTypedDepth(scope, node);
        }

        if (scopeBuilder.resolveFunctionSource(scope, body)?.kind === "elements") {
          return 0;
        }

        if (JSON_BUILT.test(findConstructorName({ catalog: scope.catalog, call: body }) ?? "")) {
          return 0;
        }

        const aggregated = aggregates.isAggregateOrWindowCall(scope, body)
          ? this.mergeNodeDepths(scope, args.slice(0, 1))
          : null;

        return resolveTypedDepth(scope, node) ?? aggregated;
      },
      TypeCast: ({ scope }, body) => {
        const { typeName, arg } = body;

        const declared = typeName?.arrayBounds ? 1 : resolveNamedDepth(scope, typeName);

        if (declared !== 1) {
          return declared;
        }

        const text = ast.getStringConstant(arg);
        const depth = text === null ? this.resolveCastDepth(scope, body) : countLiteralDepth(text);
        return Math.max(1, depth ?? 1);
      },
      ColumnRef: ({ scope, node }, body) => {
        const slot = scopes.findLocated(scope, body)?.slot;

        if (slot === "row") {
          return 0;
        }

        if (typeof slot !== "object" || slot === null) {
          return resolveTypedDepth(scope, node);
        }

        return (
          this.resolveSourceDepth(scope, { kind: "slot", scope, slot }) ??
          resolveTypedDepth(scope, node)
        );
      },
      A_Expr: ({ scope, node }, body) => {
        const call = callRules.findArrayConcatCall(scope, body);

        if (call !== undefined) {
          return this.resolveDepth(scope, { FuncCall: call });
        }

        return body.kind === "AEXPR_NULLIF"
          ? this.resolveDepth(scope, body.lexpr)
          : resolveTypedDepth(scope, node);
      },
      ParamRef: resolveDepthByType,
      A_Indirection: ({ scope, node }, body) => {
        const [first, ...others] = ast.listSelections(body.indirection);

        if (first?.kind === "field" || others.length > 0) {
          return resolveTypedDepth(scope, node);
        }

        return first?.kind === "slice" ? this.resolveDepth(scope, body.arg) : 0;
      },
    };
  }
}

const UNTYPED: SqlType = { kind: "unknown", oid: null };

const NULL_CLASS: Readonly<Record<string, NullClass>> = {
  SETOP_UNION: "all-args",
  SETOP_INTERSECT: "any-arg",
  SETOP_EXCEPT: "first-arg",
};

function findStoredColumn(source: ColumnSource | null | undefined): StoredColumn | null {
  if (source?.kind !== "expression") {
    return null;
  }

  const origin = scopes.resolveReferenceOrigin(source.scope, ast.unwrap(source.node, "ColumnRef"));
  return source.scope.catalog.findStoredColumn(typeof origin === "object" ? origin : null);
}

function listLiterals(type: SqlType): readonly SqlType[] | null {
  switch (type.kind) {
    case "literal":
      return [type];
    case "union":
      return type.members;
    default:
      return null;
  }
}

const UNKNOWN_ARM: ArmColumn = { nullability: UNPROVEN, literals: null };

const UNKNOWN_COLUMN: RecursiveColumn = { nullability: UNPROVEN, elements: UNPROVEN, depth: null };

const NULL_ELEMENTS = buildNullable("array-elements-nonnull-with-nonnull-items");

const COMBINERS = new Set<string | null>(["array_append", "array_prepend", "array_cat"]);

interface ElementArguments {
  readonly arrays?: readonly number[];
  readonly items?: readonly number[];
}

const ELEMENTS_FROM_ARGS = new Map<string | null, ElementArguments>([
  ["array_append", { arrays: [0], items: [1] }],
  ["array_prepend", { arrays: [1], items: [0] }],
  ["array_remove", { arrays: [0] }],
  ["array_replace", { arrays: [0], items: [2] }],
  ["array_fill", { items: [0] }],
  ["trim_array", { arrays: [0] }],
  ["array_shuffle", { arrays: [0] }],
  ["array_sample", { arrays: [0] }],
  ["array_larger", { arrays: [0, 1] }],
  ["array_smaller", { arrays: [0, 1] }],
  ["percentile_cont", { arrays: [0] }],
  ["percentile_disc", { arrays: [0] }],
  ["max", { arrays: [0] }],
  ["min", { arrays: [0] }],
  ["any_value", { arrays: [0] }],
  ["first_value", { arrays: [0] }],
  ["last_value", { arrays: [0] }],
  ["nth_value", { arrays: [0] }],
  ["lag", { arrays: [0, 2] }],
  ["lead", { arrays: [0, 2] }],
]);

const NONNULL_ELEMENTS = new Set<string | null>([
  "string_to_array",
  "regexp_split_to_array",
  "array_positions",
  "enum_range",
  "current_schemas",
  "parse_ident",
  "tsvector_to_array",
  "ts_lexize",
  "xpath",
  "pg_blocking_pids",
  "pg_safe_snapshot_blocking_pids",
]);

const SUBARRAYS = buildNonnull("nested-array-subarrays-never-null");

const ARRAY_OF_UNKNOWN_DEPTH = Number.NaN;
const JSON_BUILT = /^(jsonb?_build_(object|array)|jsonb?_agg|to_jsonb?|(row|array)_to_json)$/;

function runRecursiveSteps(
  bound: readonly RecursiveColumn[],
  recursiveArm: (bound: readonly RecursiveColumn[]) => readonly RecursiveColumn[],
): readonly RecursiveColumn[] {
  const step = recursiveArm(bound);

  const next = bound.map((column, index) => {
    const stepped = step[index] ?? UNKNOWN_COLUMN;

    return {
      nullability: mergeIterations(column.nullability, stepped.nullability),
      elements: mergeIterations(column.elements, stepped.elements),
      depth: mergeDepths([column.depth, stepped.depth]),
    };
  });

  const isSettled = next.every((column, index) => isSameColumn(column, bound[index]));
  return isSettled ? next : runRecursiveSteps(next, recursiveArm);
}

function mergeIterations(first: Nullability, next: Nullability): Nullability {
  return expressionNullability.mergeNullability({
    nullClass: "all-args",
    rule: "recursive-nonnull-with-nonnull-iterations",
    inputs: [first, next],
  });
}

function isSameColumn(column: RecursiveColumn, other: RecursiveColumn | undefined): boolean {
  return (
    column.nullability.kind === other?.nullability.kind &&
    column.elements.kind === other.elements.kind &&
    Object.is(column.depth, other.depth)
  );
}

function findReferencedSource(scope: ExpressionScope, reference: ColumnRef): ColumnSource | null {
  const slot = scopes.findLocated(scope, reference)?.slot;
  return typeof slot === "object" ? (slot?.target?.column.source ?? null) : null;
}

function findCarriedLiteral(constants: Constants, described: SqlType): SqlType | null {
  const type =
    constants === null ? null : constantLiterals.buildTypedConstants(constants, described).type;

  return type?.kind === "literal" || type?.kind === "union" ? type : null;
}

function resolveNodeNullability(scope: ExpressionScope, node: Node | undefined): Nullability {
  const options = { scope, expression: node, describedAsColumn: false };
  return expressionNullability.resolveExpressionNullability(options) ?? UNPROVEN;
}

function mergeItems(inputs: readonly Nullability[]): Nullability {
  return expressionNullability.mergeNullability({
    nullClass: "all-args",
    rule: "array-elements-nonnull-with-nonnull-items",
    inputs,
  });
}

function mergeConstants(lists: readonly Constants[]): Constants {
  if (!lists.every((list) => list !== null)) {
    return null;
  }

  const constants = lists.flat();
  const distinct = new Map(constants.map((constant) => [JSON.stringify(constant), constant]));
  return [...distinct.values()];
}

function collectLiterals(
  constants: readonly Constant[],
  { type }: TypedExpression,
): readonly SqlType[] | null {
  switch (type.kind) {
    case "literal":
      return [type];
    case "union":
      return type.members;
    default:
      return constants.every((constant) => constant.kind === "null") ? [] : null;
  }
}

function filterDistinctLiterals(literals: readonly SqlType[]): readonly SqlType[] {
  const valueOf = (type: SqlType) => (type.kind === "literal" ? type.value : null);

  return literals.filter(
    (type, index) => literals.findIndex((other) => valueOf(other) === valueOf(type)) === index,
  );
}

interface ElementSources {
  readonly arrays: readonly Node[];
  readonly items: readonly Node[];
}

function listElementSources(scope: ExpressionScope, call: FuncCall): ElementSources {
  const args = call.args ?? [];
  const [first] = args;
  const ordered = aggregates.findOrderedSetTypingArgs(scope, call) ?? [];

  if (ordered.length > 0 && !isArrayArgument(scope, first)) {
    return { arrays: ordered, items: [] };
  }

  const { arrays = [], items = [] } =
    ELEMENTS_FROM_ARGS.get(ast.getBuiltinName(call.funcname)) ?? {};

  return {
    arrays: arrays.flatMap((index) => args[index] ?? []),
    items: items.flatMap((index) => args[index] ?? []),
  };
}

function isNonnullElements(name: string | null, args: readonly Node[]): boolean {
  const nullString = name === "string_to_array" && args.length > 2;
  return NONNULL_ELEMENTS.has(name) && !nullString;
}

function isNullRemoval(scope: ExpressionScope, { funcname, args }: FuncCall): boolean {
  const [removed, ...others] = constantLiterals.collectConstants(scope.catalog, args?.[1]) ?? [];
  const isNull = removed?.kind === "null" && others.length === 0;
  return isNull && ast.getBuiltinName(funcname) === "array_remove";
}

function resolveLiteralElements(text: string, declared: Nullability): Nullability {
  const items = removeBounds(text.trim()).replace(/"(?:[^"\\]|\\.)*"/g, "x");

  if (!items.startsWith("{") || items.includes("\\")) {
    return declared;
  }

  return /[{,]\s*null\s*[,}]/i.test(items) ? NULL_ELEMENTS : LITERAL;
}

function buildNestedArray(leaf: Extract<SqlType, { kind: "array" }>, depth: number): SqlType {
  if (Number.isNaN(depth)) {
    return { ...leaf, element: { kind: "unknown", oid: null } };
  }

  if (depth <= 1) {
    return leaf;
  }

  const element = buildNestedArray({ ...leaf, domain: null }, depth - 1);
  return { ...leaf, element, elements: SUBARRAYS };
}

function addLevel(depth: Depth) {
  return depth === null ? ARRAY_OF_UNKNOWN_DEPTH : depth + 1;
}

function mergeDepths(depths: readonly Depth[]): Depth {
  const [first = 0, ...rest] = new Set(depths.filter((depth) => depth !== 0));
  return rest.length > 0 ? null : first;
}

function findDeepest(depths: readonly Depth[]): Depth {
  return depths.includes(null) ? null : Math.max(...depths.filter((depth) => depth !== null));
}

function canCastJsonNulls(scope: ExpressionScope, cast: TypeCast): boolean {
  if (!isNullableJsonbCast(scope, buildElementTypeName(scope, cast.typeName))) {
    return false;
  }

  const element = findSourceElementType(scope, cast);
  return element !== null && canHoldJsonb(scope, element);
}

function canCastInfiniteElements(scope: ExpressionScope, cast: TypeCast): boolean {
  const target = scope.catalog.findCastType(buildElementTypeName(scope, cast.typeName));
  return scope.builtins.canCastInfinityToNull(findSourceElementType(scope, cast), target);
}

function findSourceElementType(scope: ExpressionScope, cast: TypeCast): CatalogType | null {
  const source = scope.builtins.resolveType(scope, cast.arg);
  const base = isType(source) ? scope.catalog.findBaseType(source) : null;
  return base === null ? null : scope.catalog.findElementType(base);
}

function buildElementTypeName(scope: ExpressionScope, typeName: TypeName | undefined): TypeName {
  if (typeName?.arrayBounds !== undefined) {
    return { ...typeName, arrayBounds: undefined };
  }

  const { types } = scope.snapshot;
  const named = scope.catalog.findCastType(typeName);
  const array = types.get(scope.catalog.resolveBaseTypeOid(named?.oid ?? 0));
  const element = types.get(array?.element ?? 0);

  return element === undefined
    ? { ...typeName }
    : { names: ast.buildNames([element.schema, element.name]) };
}

function resolveOidDepth(scope: ExpressionScope, oid: Oid) {
  const type = scope.catalog.resolveSqlType(oid, "strict");
  return type.kind === "array" ? 1 : 0;
}

function resolveTypedDepth(scope: ExpressionScope, node: Node | undefined): Depth {
  const type = scope.builtins.resolveType(scope, node);

  if (type === null) {
    return null;
  }

  return type === "unknown-literal" ? 0 : resolveOidDepth(scope, type.oid);
}

function resolveDepthByType({ scope, node }: DepthContext): Depth {
  return resolveTypedDepth(scope, node);
}

function resolveNamedDepth(scope: ExpressionScope, typeName: TypeName | undefined): Depth {
  const type = scope.catalog.findCastType(typeName);
  return type === null ? null : resolveOidDepth(scope, type.oid);
}

function countLiteralDepth(text: string) {
  const [braces = ""] = removeBounds(text).replaceAll(/\s/g, "").match(/^\{*/) ?? [];
  return braces.length;
}

function removeBounds(text: string) {
  return text.replace(/^\s*(?:\[[^\]]*\]\s*)+=\s*/, "");
}
