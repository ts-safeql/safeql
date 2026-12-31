import {
  FIRST_USER_OID,
  isArrayType,
  toJsonLeaf,
  type CatalogType,
  type StoredColumn,
} from "./catalog";
import { constantLiterals, expressionNullability } from "./expr";
import { type ColumnSource, type ExpressionScope, isType, SourceCache, scopes } from "./scope";
import type {
  A_Expr,
  ColumnRef,
  FuncCall,
  JsonAggConstructor,
  JsonArrayAgg,
  JsonArrayConstructor,
  JsonKeyValue,
  JsonObjectConstructor,
  JsonOutput,
  JsonValueExpr,
  Node,
  SubLink,
  WindowDef,
} from "@pgsql/types";
import { ast } from "./ast";
import { callRules } from "./calls";
import { scopeBuilder, type Slot, type NamespaceItem } from "./relations";
import {
  findConstructorName,
  isArrayIndex,
  type Key,
  listPathKeys,
  PATH_OPERATORS,
  resolvePath,
} from "./json-paths";
import type { CheckedShapeResolver } from "./json-schema";
import type { ArrayElementPolicy, Oid } from "./types";
import type { ColumnOrigin, SqlType } from "../render/render";
import {
  type Nullability,
  UNPROVEN,
  toElementNullability,
  buildNonnull,
  buildNullable,
  removeBuiltins,
} from "./rules";

interface ShapeInputs {
  readonly policy: ArrayElementPolicy;
  readonly checked: CheckedShapeResolver;
}

interface ResolveJsonColumnOptions {
  readonly scope: ExpressionScope;
  readonly node: Node | undefined;
  readonly source: ColumnSource | null;
  readonly type: SqlType;
  readonly depth: number;
}

type ResolvedJsonColumn = { readonly type: SqlType; readonly nullability: Nullability | null };

export type JsonLeaf = "string" | "number" | "boolean";

export type SqlSource = Readonly<{ type: Oid; column: ColumnOrigin | null }>;

export type JsonShape = Readonly<
  | { kind: "leaf"; leaf: JsonLeaf; from?: SqlSource }
  | { kind: "literal"; value: string | number | boolean; type: Oid | null; from?: SqlSource }
  | { kind: "null"; from?: SqlSource }
  | { kind: "missing"; from?: SqlSource }
  | {
      kind: "object";
      fields: readonly Readonly<{
        key: string;
        shape: JsonShape;
        nullability: Nullability;
        optional?: boolean;
      }>[];
      open?: boolean;
      from?: SqlSource;
    }
  | { kind: "array"; element: JsonShape; elements: Nullability; from?: SqlSource }
  | { kind: "record"; value: JsonShape; from?: SqlSource }
  | { kind: "union"; members: readonly JsonShape[] }
  | { kind: "any"; from?: SqlSource }
>;

type ObjectShape = Extract<JsonShape, { kind: "object" }>;

export type JsonField = ObjectShape["fields"][number];

type SetOperationSource = Extract<ColumnSource, { kind: "setop" }>;

type StoredSource = Extract<ColumnSource, { kind: "stored" }>;

type Located = readonly [ExpressionScope, NamespaceItem];

type ScopedNode = readonly [ExpressionScope, Node | undefined];

interface ResultShape {
  readonly shape: JsonShape;
  readonly constant: boolean;
}

interface ChangeShapeOptions {
  readonly scope: ExpressionScope;
  readonly expression: A_Expr;
  readonly left: JsonShape;
  readonly right: JsonShape | null;
}

interface KeyRead {
  readonly shape: JsonShape;
  readonly present: Nullability;
  readonly filled: Nullability;
}

interface ReadKeyOptions {
  readonly shape: JsonShape;
  readonly key: Key;
  readonly fromPath: boolean;
}

interface FromCallOptions {
  readonly scope: ExpressionScope;
  readonly call: FuncCall;
  readonly args: readonly Node[];
}

interface AggregateSyntax {
  readonly over?: WindowDef;
  readonly agg_filter?: Node;
  readonly agg_within_group?: boolean;
}

interface FromAggregateOptions {
  readonly scope: ExpressionScope;
  readonly call: AggregateSyntax;
  readonly args: readonly (Node | undefined)[];
}

interface ListRowFieldsOptions {
  readonly scope: ExpressionScope;
  readonly item: NamespaceItem;
  readonly present: boolean;
}

interface BuildArrayOptions {
  readonly scope: ExpressionScope;
  readonly elements: readonly (Node | undefined)[];
  readonly shapes: readonly JsonShape[];
}

interface BuildObjectOptions {
  readonly scope: ExpressionScope;
  readonly keys: readonly string[];
  readonly values: readonly (Node | undefined)[];
  readonly absentOnNull: boolean;
}

interface BuildTypeShapeOptions {
  readonly scope: ExpressionScope;
  readonly type: CatalogType | undefined;
  readonly stored: StoredColumn | null;
}

interface StandardConstructor {
  readonly pairs: readonly JsonKeyValue[];
  readonly aggregate: JsonAggConstructor | undefined;
  readonly output: JsonOutput | undefined;
  readonly absentOnNull: boolean;
  readonly array: boolean;
}

export class JsonShapeBuilder {
  private readonly sourceShapes = new SourceCache<JsonShape>();
  private readonly keyReads = new WeakMap<ExpressionScope, Map<A_Expr, KeyRead | null>>();

  constructor(private readonly inputs: ShapeInputs) {}

  resolveColumn(options: ResolveJsonColumnOptions): ResolvedJsonColumn {
    const { scope, node, source, type, depth } = options;

    const resolveShape = () => {
      return node === undefined ? this.fromSource(scope, source) : this.fromNode(scope, node);
    };

    if (type.kind === "array" && type.element.kind === "json") {
      const element = Array.from({ length: depth }).reduce(toElementShape, resolveShape());
      const shape = hasUnknown(element) ? null : element;
      return { type: { ...type, element: { ...type.element, shape } }, nullability: null };
    }

    if (type.kind !== "json") {
      return { type, nullability: null };
    }

    const json = resolveShape();
    const nullability = node === undefined ? null : this.resolveNullability(scope, node);
    return { type: hasUnknown(json) ? type : { ...type, shape: json }, nullability };
  }

  listKeyReadInputs(scope: ExpressionScope, expression: A_Expr): readonly Nullability[] | null {
    const read = this.readKeys(scope, expression);
    const isText = TEXT_READS.has(ast.getOperatorName(expression) ?? "");
    const inputs = read && (isText ? [read.present, resolveFilled(read)] : [read.present]);
    return inputs && inputs.map(removeBuiltins);
  }

  private fromNode(scope: ExpressionScope, node: Node | undefined): JsonShape {
    if (node === undefined) {
      return ANY;
    }

    const [key, body] = ast.getEntry(node);

    switch (key) {
      case "A_Const":
      case "TypeCast": {
        const row = this.findWholeRow(scope, node);
        return row === null ? this.fromConstant(scope, node) : this.buildRowObject(row);
      }
      case "ColumnRef":
        return this.fromReference(scope, body);
      case "FuncCall": {
        const shape = this.fromCall({ scope, call: body, args: body.args ?? [] });

        if (shape === null) {
          return this.fromSourceType(scope, { kind: "expression", scope, node });
        }

        const aggregate = /_agg(_strict)?$/.test(ast.getCalleeName(body) ?? "");
        const kind = body.over ? "window-aggregate" : "aggregate";
        scope.builtins.recordCall({ scope, call: body, kind: aggregate ? kind : "json" });
        return shape;
      }
      case "A_Expr":
        return (
          this.fromOperation(scope, body) ??
          this.fromSourceType(scope, { kind: "expression", scope, node })
        );
      case "SubLink":
        return this.fromSublink(scope, body);
      case "CoalesceExpr":
        return this.fromCoalesce(scope, body.args ?? []);
      case "CaseExpr":
        return this.fromResults(scope, callRules.listCaseResults(scope, body));
      case "SQLValueFunction":
        return STRING_LEAF;
      case "JsonObjectConstructor":
        return this.fromStandard(scope, toListedConstructor(body, false));
      case "JsonArrayConstructor":
        return this.fromStandard(scope, toListedConstructor(body, true));
      case "JsonArrayAgg":
        return this.fromStandard(scope, toAggregateConstructor(body));
      case "RowExpr":
        return this.buildRow(scope, body.args ?? []);
      case "A_ArrayExpr": {
        const elements = body.elements ?? [];
        const shapes = this.collectSharedShapes(scope, listFilledSources(scope, elements));
        return this.buildArray({ scope, elements, shapes });
      }
      default:
        return this.fromSourceType(scope, { kind: "expression", scope, node });
    }
  }

  private resolveNullability(scope: ExpressionScope, node: Node | undefined): Nullability {
    const grouped = scopes.findGroupingNull(scope, node);

    if (grouped !== null) {
      return grouped;
    }

    const [key] = ast.getEntry(node);

    if (/^Json(Object|Array)Constructor$/.test(key ?? "")) {
      return BUILT;
    }

    const call = ast.unwrap(node, "FuncCall");
    const [arg, ...rest] = call?.args ?? [];
    const pretty = rest.every((flag) => ast.unwrap(flag, "A_Const")?.boolval !== undefined);
    const toJson = call !== undefined && TO_JSON.has(findBuiltinConstructor(scope, call) ?? "");

    if (toJson && pretty) {
      return this.resolveNullability(scope, arg);
    }

    return this.resolveValueNullability(scope, node);
  }

  private fromSource(scope: ExpressionScope, given: ColumnSource | null): JsonShape {
    return this.sourceShapes.resolve(given, (source) => this.buildSourceShape(scope, source));
  }

  private buildSourceShape(scope: ExpressionScope, source: ColumnSource | null): JsonShape {
    switch (source?.kind) {
      case "expression":
        return this.fromNode(source.scope, source.node);
      case "stored":
        return this.fromStoredColumn(scope, source);
      case "setop":
        return this.fromSetOperation(source);
      case "values": {
        const sources = listFilledSources(source.scope, source.nodes);
        return buildUnion(this.collectSharedShapes(scope, sources).map(widenShape));
      }
      case "elements": {
        const array = this.fromNode(source.scope, source.array);
        return array.kind === "array" && array.element.kind !== "array" ? array.element : ANY;
      }
      case "known":
        return this.fromSourceType(scope, source);
      case "recursive":
        return this.fromSourceType(source.scope, source);
      default:
        return ANY;
    }
  }

  private fromStoredColumn(scope: ExpressionScope, stored: StoredSource): JsonShape {
    const { relation, column } = stored;
    const type = scope.snapshot.types.get(column.typeOid);
    const checked = scope.catalog.isCheckEnforced(relation) ? stored : null;
    const shape = this.buildTypeShape({ scope, type, stored: checked });
    return setColumn(shape, { table: relation.oid, column: column.number });
  }

  private resolveValueNullability(scope: ExpressionScope, node: Node | undefined): Nullability {
    const row = this.findWholeRow(scope, node);

    if (row !== null) {
      const [owner, item] = row;
      return scopes.resolveRowNullability({ scope, owner, entry: item.entry });
    }

    const nullability = expressionNullability.resolveNullability(scope, node);
    const source = this.resolveSource(scope, ast.unwrap(node, "ColumnRef"));
    const unproven = nullability.kind === "nullable" && nullability.reason.kind === "no-rule";

    if (!unproven || source?.kind !== "expression") {
      return nullability;
    }

    return this.resolveNullability(source.scope, source.node);
  }

  private fromSetOperation(source: SetOperationSource): JsonShape {
    const arms = (["larg", "rarg"] as const).map((key) => {
      const arm = scopes.findArmScope(source.scope, key);
      const output = arm && scopeBuilder.buildOutputColumns(arm);
      return output?.columns[source.index]?.source ?? null;
    });

    const filled = arms.filter((arm) => arm?.kind !== "expression" || isFilled(arm.node));
    return buildUnion(this.collectSharedShapes(source.scope, filled));
  }

  private fromType(scope: ExpressionScope, type: CatalogType | undefined): JsonShape {
    return this.buildTypeShape({ scope, type, stored: null });
  }

  private buildTypeShape({ scope, type, stored }: BuildTypeShapeOptions): JsonShape {
    if (type === undefined || type.kind === "pseudo") {
      return ANY;
    }

    const base = scope.catalog.findBaseType(type);
    const from = { type: type.oid, column: null };

    if (JSON_TYPES.has(scope.catalog.toTypeName(base))) {
      return setSource(this.inputs.checked.resolveShape({ typeOid: type.oid, stored }), from);
    }

    if (base.kind === "composite") {
      return this.fromCompositeType(scope, base);
    }

    return setSource(this.fromPlainType(scope, base), from);
  }

  private fromCompositeType(scope: ExpressionScope, type: CatalogType): JsonShape {
    const columns = scope.snapshot.relations.get(type.relation)?.columns ?? [];

    const fields = columns.map(({ name, typeOid }) => {
      return {
        key: name,
        shape: this.fromType(scope, scope.snapshot.types.get(typeOid)),
        nullability: UNPROVEN,
      };
    });

    return { kind: "object", fields };
  }

  private fromPlainType(scope: ExpressionScope, type: CatalogType): JsonShape {
    const elements = toElementNullability(this.inputs.policy);
    const element = isArrayType(type) ? scope.snapshot.types.get(type.element) : undefined;

    if (element !== undefined) {
      return listOf(this.fromType(scope, element), elements);
    }

    if (type.oid >= FIRST_USER_OID && type.kind === "base") {
      return EXTENSION_LEAVES.get(type.name) ?? STRING_LEAF;
    }

    const name = scope.catalog.toTypeName(type);
    const named = NUMBER_TYPES.has(name) ? "number" : name === "bool" ? "boolean" : null;
    return { kind: "leaf", leaf: named ?? "string" };
  }

  private fromConstant(scope: ExpressionScope, node: Node): JsonShape {
    const [constant] = constantLiterals.collectConstants(scope.catalog, node) ?? [];
    const value = constant?.kind === "value" ? constant : null;

    if (value?.lossless) {
      return { kind: "literal", value: value.value, type: null };
    }

    if (typeof value?.value === "number") {
      return { kind: "leaf", leaf: "number" };
    }

    const source = { kind: "expression", scope, node } as const;
    return ast.unwrap(node, "TypeCast") === undefined ? ANY : this.fromSourceType(scope, source);
  }

  private fromReference(scope: ExpressionScope, columnRef: ColumnRef): JsonShape {
    const row = this.findRow(scope, columnRef);

    if (row !== null) {
      return this.buildRowObject(row);
    }

    const reference = scopes.resolveReference(scope, columnRef);

    if (reference.kind !== "column") {
      return ANY;
    }

    const traced = this.fromSource(scope, this.resolveSource(scope, columnRef));
    const unknown = traced.kind === "any" && traced.from === undefined;
    return unknown ? this.fromType(scope, reference.type) : traced;
  }

  private resolveSource(
    scope: ExpressionScope,
    columnRef: ColumnRef | undefined,
  ): ColumnSource | null {
    const reference = scopes.resolveReference(scope, columnRef);

    if (reference.kind !== "column") {
      return null;
    }

    const hasReferenceKey = ({ target }: Slot) => {
      return target !== null && scopes.toTargetKey(target) === reference.key;
    };

    const located = findOutward(scope, (at) => {
      return at.namespace.flatMap((item) => item.slots).find(hasReferenceKey);
    });

    const [, slot] = located ?? [];
    const target = slot?.target;
    const own = target?.entry.columns.find((each) => each.attnum === target.column.attnum);
    return (own ?? target?.column)?.source ?? null;
  }

  private findWholeRow(scope: ExpressionScope, node: Node | undefined): Located | null {
    const cast = ast.unwrap(node, "TypeCast");
    const row = this.findRow(scope, ast.unwrap(cast === undefined ? node : cast.arg, "ColumnRef"));

    const [, item] = row ?? [];
    const target = cast === undefined ? null : findCastName(node);
    return target === null || target === item?.entry?.relation?.name ? row : null;
  }

  private findRow(scope: ExpressionScope, columnRef: ColumnRef | undefined): Located | null {
    if (ast.isStar(columnRef?.fields?.at(-1))) {
      const row = scopes.findStarredRow(scope, columnRef);
      return row && [scope, row];
    }

    const [name, ...rest] = ast.listNames(columnRef?.fields);

    if (scopes.resolveReference(scope, columnRef).kind !== "row" || rest.length > 0) {
      return null;
    }

    return findOutward(scope, (at) => at.namespace.find((item) => item.name === name));
  }

  private buildRowObject([scope, item]: Located): JsonShape {
    const fields = this.listRowFields({ scope, item, present: item.entry !== null });
    return fields === null ? ANY : { kind: "object", fields: mergeRepeatedKeys(fields) };
  }

  private buildRow(scope: ExpressionScope, args: readonly Node[]): JsonShape {
    const values = args.map((arg) => this.listRowValues(scope, arg));

    if (values.includes(null)) {
      return ANY;
    }

    const fields = values.flatMap((value) => value ?? []);
    return { kind: "object", fields: fields.map((field, i) => ({ ...field, key: `f${i + 1}` })) };
  }

  private listRowValues(scope: ExpressionScope, arg: Node): readonly JsonField[] | null {
    if (!isStarred(arg)) {
      const shape = this.fromNode(scope, arg);
      return [{ key: "", shape, nullability: this.resolveNullability(scope, arg) }];
    }

    const starred = scopes.findStarredItems(scope, ast.unwrap(arg, "ColumnRef")) ?? [];
    const [item] = starred;
    return starred.length === 1 ? this.listRowFields({ scope, item, present: false }) : null;
  }

  private listRowFields({ scope, item, present }: ListRowFieldsOptions) {
    if (!item.complete || item.slots.some((slot) => slot.name === null)) {
      return null;
    }

    return item.slots.map((slot): JsonField => {
      const { name, target } = slot;

      if (target === null) {
        return { key: name ?? "", shape: ANY, nullability: UNPROVEN };
      }

      const { source } = target.column;
      const joined: ColumnSource = { kind: "slot", scope, slot };
      const own = item.entry === null ? undefined : target.column.stored?.name;

      const nullability =
        scopes.findNarrowed(scope, scopes.toTargetKey(target)) ??
        scopes.resolveSourceNullability(scope, present ? source : joined);

      return { key: own ?? name ?? "", shape: this.fromSource(scope, source), nullability };
    });
  }

  private fromCall({ scope, call, args }: FromCallOptions): JsonShape | null {
    const name = findBuiltinConstructor(scope, call) ?? "";
    const [first] = args;

    if (TO_JSON.has(name)) {
      return args.length <= 2 ? this.fromNode(scope, first) : ANY;
    }

    if (/^jsonb?_build_array$/.test(name)) {
      return this.buildArray({ scope, elements: args, shapes: this.collectShapes(scope, args) });
    }

    if (/^jsonb?_agg_strict$/.test(name)) {
      return removeNulls(this.fromAggregate({ scope, call, args }));
    }

    if (/^(jsonb?|array)_agg$/.test(name)) {
      return this.fromAggregate({ scope, call, args });
    }

    return /^jsonb?_build_object$/.test(name) ? this.buildKeyedObject(scope, args) : null;
  }

  private fromOperation(scope: ExpressionScope, expression: A_Expr): JsonShape | null {
    const operator = ast.getOperatorName(expression) ?? "";
    const source = { kind: "expression", scope, node: { A_Expr: expression } } as const;
    const isRead = READS.has(operator);

    if (
      !(isRead || CHANGES.has(operator)) ||
      !this.isJsonValued(scope, source) ||
      !scope.builtins.isBuiltinOperation(scope, expression)
    ) {
      return null;
    }

    const left = this.fromNode(scope, expression.lexpr);
    const right = operator === "||" ? this.fromNode(scope, expression.rexpr) : null;
    const read = isRead ? this.readKeys(scope, expression) : null;
    const isStored = [left, right].some((shape) => shape && this.isJsonStored(scope, shape));
    const type = scope.builtins.resolveSourceType(source);
    const shape = isRead ? read?.shape : this.changeShape({ scope, expression, left, right });

    if (!shape) {
      return null;
    }

    const typed =
      isStored && isType(type) ? setSource(shape, { type: type.oid, column: null }) : shape;

    return read === null ? typed : addNull(typed, read.filled);
  }

  private changeShape({ scope, expression, left, right }: ChangeShapeOptions): JsonShape | null {
    return right === null
      ? removeKeys(left, this.listRemovedKeys(scope, expression))
      : mergeDocuments(left, right);
  }

  private readKeys(scope: ExpressionScope, expression: A_Expr): KeyRead | null {
    const known = this.keyReads.get(scope) ?? new Map<A_Expr, KeyRead | null>();
    const found = known.get(expression);

    if (found !== undefined) {
      return found;
    }

    const read = this.buildKeyRead(scope, expression);
    this.keyReads.set(scope, known.set(expression, read));
    return read;
  }

  private buildKeyRead(scope: ExpressionScope, expression: A_Expr): KeyRead | null {
    const { lexpr, rexpr } = expression;
    const operator = ast.getOperatorName(expression) ?? "";
    const isRead = READS.has(operator) || TEXT_READS.has(operator);
    const right = { snapshot: scope.snapshot, operator, right: rexpr };
    const keys = isRead ? resolvePath(right) : null;

    if (keys === null) {
      return null;
    }

    const document: KeyRead = {
      shape: this.fromNode(scope, lexpr),
      present: this.resolveNullability(scope, lexpr),
      filled: BUILT,
    };

    const fromPath = PATH_OPERATORS.has(operator);

    return keys.reduce<KeyRead | null>((read, key) => {
      return read && readKey(read, { key, fromPath });
    }, document);
  }

  private listRemovedKeys(scope: ExpressionScope, expression: A_Expr): readonly string[] | null {
    const { rexpr } = expression;
    const isPath = ast.getOperatorName(expression) === "#-";
    const type = scope.builtins.resolveType(scope, rexpr);
    const isList = isPath || (isType(type) && isArrayType(type));
    const keys = listPathKeys({ snapshot: scope.snapshot, node: rexpr, isList });
    return isPath && keys?.length !== 1 ? null : keys;
  }

  private buildKeyedObject(scope: ExpressionScope, args: readonly Node[]): JsonShape {
    if (args.length % 2 === 1) {
      return ANY;
    }

    const keys = args.filter((_, index) => index % 2 === 0).map((key) => findKeyText(scope, key));

    if (keys.includes(null)) {
      return ANY;
    }

    const pairs = new Map(keys.map((key, index) => [String(key), args[index * 2 + 1]]));
    const values = [...pairs.values()];
    return this.buildObject({ scope, keys: [...pairs.keys()], values, absentOnNull: false });
  }

  private collectShapes(scope: ExpressionScope, nodes: readonly (Node | undefined)[]): JsonShape[] {
    return nodes.filter(isFilled).map((node) => this.fromNode(scope, node));
  }

  private collectSharedShapes(
    scope: ExpressionScope,
    sources: readonly (ColumnSource | null)[],
  ): JsonShape[] {
    const typed = sources.filter((source) => !isUntypedConstant(source));
    const types = typed.map((source) => scope.builtins.resolveSourceType(source)).filter(isType);
    const bases = types.map((type) => scope.catalog.findBaseType(type));
    const shapes = typed.map((source) => this.fromSourceType(scope, source));
    const keepsText = shapes.every((shape) => shape.kind === "leaf" && shape.leaf === "string");
    const shared = this.findCommonType(scope, sources);
    const isJson = shared !== null && JSON_TYPES.has(scope.catalog.toTypeName(shared));

    return sources.map((source) => {
      return keepsText || !isUntypedConstant(source)
        ? setLiteralType(this.fromSource(scope, source), isJson ? null : shared)
        : buildUnion(bases.map((type) => this.fromSourceType(scope, toCastSource(source, type))));
    });
  }

  private findCommonType(
    scope: ExpressionScope,
    sources: readonly (ColumnSource | null)[],
  ): CatalogType | null {
    const types = sources.map((source) => scope.builtins.resolveSourceType(source));
    const type = scope.builtins.findCommonType(types);
    return isType(type) ? type : null;
  }

  private fromSourceType(scope: ExpressionScope, source: ColumnSource | null): JsonShape {
    const type = scope.builtins.resolveSourceType(source);

    if (type === "unknown-literal") {
      return STRING_LEAF;
    }

    const shape = this.fromType(scope, type ?? undefined);

    if (shape.kind !== "array") {
      return shape;
    }

    const elements = scope.derived.resolveSourceElements(source);
    const depth = scope.derived.resolveSourceDepth(scope, source);
    const isKnown = depth !== null && !Number.isNaN(depth);
    return isKnown ? buildNestedList({ ...shape, elements }, depth) : ANY;
  }

  private buildObject({ scope, keys, values, absentOnNull }: BuildObjectOptions) {
    const fields = values.map((value, index) => {
      return {
        key: keys[index],
        shape: this.fromNode(scope, value),
        nullability: this.resolveNullability(scope, value),
      };
    });

    const present = absentOnNull ? fields.map(toAbsentOnNull) : fields;
    return { kind: "object", fields: mergeRepeatedKeys(present) } as const;
  }

  private buildArray({ scope, elements, shapes }: BuildArrayOptions): JsonShape {
    const nullabilities = elements.map((value) => this.resolveNullability(scope, value));

    return listOf(buildUnion(shapes), mergeNullabilities(nullabilities));
  }

  private fromAggregate({ scope, call, args }: FromAggregateOptions): JsonShape {
    const [arg] = args;

    if (args.length !== 1 || call.agg_within_group !== undefined) {
      return ANY;
    }

    const rows = toRowsBeforeGrouping(scope, call);
    const proven = callRules.listNullRejected(rows, call.agg_filter);
    const filtered = scopes.addNarrowedKeys({ scope: rows, keys: proven, by: "filter" });
    return listOf(this.fromNode(filtered, arg), this.resolveNullability(filtered, arg));
  }

  private fromSublink(scope: ExpressionScope, sublink: SubLink): JsonShape {
    const kind = String(sublink.subLinkType);

    if (/^(EXISTS|ANY|ALL)_SUBLINK$/.test(kind)) {
      return BOOLEAN_LEAF;
    }

    if (!/^(EXPR|ARRAY)_SUBLINK$/.test(kind)) {
      return ANY;
    }

    const { inner, source } = scopeBuilder.findSubqueryColumn(scope, sublink);
    const shape = this.fromSource(inner, source);

    if (kind === "EXPR_SUBLINK") {
      return shape;
    }

    const elements =
      source?.kind === "expression"
        ? this.resolveNullability(source.scope, source.node)
        : scopes.resolveSourceNullability(inner, source);

    return listOf(shape, elements);
  }

  private fromStandard(scope: ExpressionScope, built: StandardConstructor): JsonShape {
    const { pairs, aggregate, absentOnNull } = built;
    const absent = absentOnNull ? removeNulls : (shape: JsonShape) => shape;
    const inputs = pairs.map((pair) => findJsonInput(pair.value));

    if (inputs.includes(undefined) || !isJsonReturning(scope, built.output)) {
      return ANY;
    }

    if (aggregate) {
      return absent(this.fromAggregate({ scope, call: aggregate, args: inputs }));
    }

    if (built.array) {
      const shapes = this.collectShapes(scope, inputs);
      return absent(this.buildArray({ scope, elements: inputs, shapes }));
    }

    const keys = pairs.map((pair) => findKeyText(scope, pair.key));

    if (keys.includes(null)) {
      return ANY;
    }

    return this.buildObject({ scope, keys: keys.map(String), values: inputs, absentOnNull });
  }

  private fromResults(scope: ExpressionScope, results: readonly ScopedNode[]): JsonShape {
    const sources = results.flatMap(([at, result]) => listFilledSources(at, [result]));
    return mergeResults(this.listResults(scope, sources));
  }

  private fromCoalesce(scope: ExpressionScope, args: readonly Node[]): JsonShape {
    const kept = args.filter(isFilled);
    const last = kept.findIndex((arg) => this.resolveNullability(scope, arg).kind !== "nullable");
    const results = this.listResults(scope, listFilledSources(scope, kept));
    return mergeResults(last === -1 ? results : results.slice(0, last + 1));
  }

  private listResults(scope: ExpressionScope, sources: readonly ColumnSource[]): ResultShape[] {
    const json = sources.some((source) => this.isJsonValued(scope, source));
    const type = this.findCommonType(scope, sources);

    const results = this.collectSharedShapes(scope, sources).map((shape, index) => {
      const source = sources[index];
      const constant = findPlainJson(source, json);
      const empty = constant !== null || isEmptyArray(source, shape);
      return { shape: constant ?? shape, constant: empty };
    });

    const isStored = results.some(({ shape }) => this.isJsonStored(scope, shape));
    const from = isStored && type !== null ? { type: type.oid, column: null } : null;

    return results.map(({ shape, constant }) => {
      return { shape: from === null ? setColumn(shape, null) : setSource(shape, from), constant };
    });
  }

  private isJsonStored(scope: ExpressionScope, shape: JsonShape): boolean {
    if (shape.kind === "union") {
      return shape.members.some((member) => this.isJsonStored(scope, member));
    }

    const type = scope.snapshot.types.get(shape.from?.type ?? 0);
    return type !== undefined && this.isJsonType(scope, type);
  }

  private isJsonValued(scope: ExpressionScope, source: ColumnSource): boolean {
    const type = scope.builtins.resolveSourceType(source);
    return isType(type) && this.isJsonType(scope, type);
  }

  private isJsonType(scope: ExpressionScope, type: CatalogType): boolean {
    return JSON_TYPES.has(scope.catalog.toTypeName(scope.catalog.findBaseType(type)));
  }
}

const STRING_LEAF: JsonShape = { kind: "leaf", leaf: "string" };
const BOOLEAN_LEAF: JsonShape = { kind: "leaf", leaf: "boolean" };

const EXTENSION_LEAVES: ReadonlyMap<string, JsonShape> = new Map(
  Object.entries({
    hstore: { kind: "record", value: STRING_LEAF },
    geometry: {
      kind: "object",
      open: true,
      fields: [
        {
          key: "type",
          shape: STRING_LEAF,
          nullability: buildNonnull("geojson-type-key-never-null"),
        },
      ],
    },
  }),
);

export const ANY: JsonShape = { kind: "any" };
export const NULL_SHAPE: JsonShape = { kind: "null" };
export const BUILT = buildNonnull("json-built-value-never-null");
const NUMBER_TYPES = new Set(["int2", "int4", "int8", "float4", "float8", "numeric"]);
export const JSON_TYPES = new Set(["json", "jsonb"]);
const NULLABLE_KINDS = new Set<JsonShape["kind"]>(["any", "null"]);
const EMPTY_KINDS = new Set<JsonShape["kind"]>(["null", "missing"]);
const CHANGES = new Set(["||", "-", "#-"]);
const READS = new Set(["->", "#>"]);
const TEXT_READS = new Set(["->>", "#>>"]);
const MISSING_KEY = buildNullable("json-key-can-be-missing");
const MISSING: JsonShape = { kind: "missing" };
const FORBIDDEN_KEY: KeyRead = { shape: MISSING, present: MISSING_KEY, filled: BUILT };
const TO_JSON = new Set(["to_json", "to_jsonb", "row_to_json", "array_to_json"]);

function findCastName(node: Node | undefined): string | undefined {
  const typeName = ast.unwrap(node, "TypeCast")?.typeName;
  const names = ast.listNames(typeName?.names);
  const [schema] = names;
  const builtin = names.length === 1 || (names.length === 2 && schema === "pg_catalog");

  if (typeName === undefined) {
    return undefined;
  }

  return builtin && typeName.arrayBounds === undefined ? names.at(-1) : "";
}

function findConstantText(node: Node | undefined): string | null {
  return ast.getStringConstant(ast.unwrap(node, "TypeCast")?.arg ?? node);
}

function findKeyText(scope: ExpressionScope, node: Node | undefined): string | null {
  const [constant, ...rest] = constantLiterals.collectConstants(scope.catalog, node) ?? [];
  const keepsText = constant?.kind === "value" && constant.lossless && rest.length === 0;
  return keepsText ? String(constant.value) : null;
}

function listFilledSources(
  scope: ExpressionScope,
  nodes: readonly (Node | undefined)[],
): ColumnSource[] {
  return nodes.filter(isFilled).map((node) => ({ kind: "expression", scope, node }));
}

function isUntypedConstant(source: ColumnSource | null): boolean {
  return source?.kind === "expression" && ast.unwrap(source.node, "A_Const")?.sval !== undefined;
}

function toCastSource(source: ColumnSource | null, type: CatalogType): ColumnSource | null {
  if (source?.kind !== "expression") {
    return source;
  }

  const typeName = { names: ast.buildNames([type.schema, type.name]) };
  return { ...source, node: { TypeCast: { arg: source.node, typeName } } };
}

function isStarred(node: Node): boolean {
  const fields = ast.unwrap(node, "A_Indirection")?.indirection;
  return ast.hasStar(ast.unwrap(node, "ColumnRef")) || ast.isStar(fields?.at(-1));
}

function toElementShape(shape: JsonShape): JsonShape {
  switch (shape.kind) {
    case "array":
      return shape.element;
    case "union":
      return buildUnion(shape.members.map(toElementShape));
    default:
      return ANY;
  }
}

function listMembers(shape: JsonShape): readonly JsonShape[] {
  return shape.kind === "union" ? shape.members : [shape];
}

function hasUnknown(shape: JsonShape): boolean {
  return listMembers(shape).some((member) => member.kind === "any");
}

function setLiteralType(shape: JsonShape, type: CatalogType | null): JsonShape {
  return shape.kind === "literal" ? { ...shape, type: type?.oid ?? null } : shape;
}

export function buildUnion(shapes: readonly JsonShape[]): JsonShape {
  const all = shapes.flatMap(listMembers);
  const members = all.filter((each) => each.kind !== "missing");

  if (members.some((each) => each.kind === "any" && each.from === undefined)) {
    return ANY;
  }

  if (members.length === 0) {
    return all.at(0) ?? ANY;
  }

  const [only] = members;
  return members.length === 1 ? only : { kind: "union", members };
}

function listOf(element: JsonShape, elements: Nullability): JsonShape {
  return { kind: "array", element, elements };
}

function setSource(shape: JsonShape, from: SqlSource): JsonShape {
  return shape.kind === "union"
    ? { ...shape, members: shape.members.map((member) => setSource(member, from)) }
    : { ...shape, from };
}

function setColumn(shape: JsonShape, column: ColumnOrigin | null): JsonShape {
  if (shape.kind === "union") {
    return { ...shape, members: shape.members.map((member) => setColumn(member, column)) };
  }

  return shape.from === undefined ? shape : { ...shape, from: { ...shape.from, column } };
}

function isFilled(node: Node | undefined) {
  return node !== undefined && !ast.isNullConstant(node);
}

function findPlainJson(source: ColumnSource, json: boolean): JsonShape | null {
  const node = source.kind === "expression" ? source.node : undefined;
  const cast = findCastName(node);
  const parsed = cast === undefined ? json : JSON_TYPES.has(cast);

  switch (parsed ? findConstantText(node)?.trim() : null) {
    case "[]":
      return listOf(ANY, UNPROVEN);
    case "{}":
      return { kind: "object", fields: [] };
    case "null":
      return NULL_SHAPE;
    default:
      return null;
  }
}

function isEmptyArray(source: ColumnSource, shape: JsonShape): boolean {
  const node = source.kind === "expression" ? source.node : undefined;
  return shape.kind === "array" && findConstantText(node)?.trim() === "{}";
}

function mergeResults(results: readonly ResultShape[]): JsonShape {
  const members = results.flatMap(({ shape, constant }) => {
    return listMembers(shape).map((member) => ({ shape: member, constant }));
  });

  const built = new Set(members.filter((each) => !each.constant).map((each) => each.shape.kind));
  const kept = members.filter((each) => !each.constant || !built.has(each.shape.kind));
  const shapes = kept.map((each) => each.shape);
  const unknown = shapes.find((shape) => shape.kind === "any");

  if (unknown !== undefined) {
    return unknown;
  }

  const canBeEmpty = members.some((each) => each.constant && each.shape.kind === "object");
  return buildUnion(canBeEmpty ? shapes.map(setKeysOptional) : shapes);
}

function buildNestedList(list: JsonShape, depth: number): JsonShape {
  const levels = Array.from({ length: depth - 1 });
  return levels.reduce<JsonShape>((element) => ({ ...list, element, elements: BUILT }), list);
}

function isJsonReturning(scope: ExpressionScope, output: JsonOutput | undefined): boolean {
  const target = output?.typeName;
  return target === undefined || JSON_TYPES.has(scope.catalog.findCastTypeName(target) ?? "");
}

function findJsonInput(value: JsonValueExpr | undefined): Node | undefined {
  return value?.format?.format_type === "JS_FORMAT_DEFAULT" ? value.raw_expr : undefined;
}

function toListedConstructor(
  body: JsonObjectConstructor | JsonArrayConstructor,
  array: boolean,
): StandardConstructor {
  const pairs = (body.exprs ?? []).map((each): JsonKeyValue => {
    return ast.unwrap(each, "JsonKeyValue") ?? { value: ast.unwrap(each, "JsonValueExpr") };
  });

  const absentOnNull = body.absent_on_null === true;
  return { pairs, aggregate: undefined, output: body.output, absentOnNull, array };
}

function toAggregateConstructor(body: JsonArrayAgg): StandardConstructor {
  const aggregate = body.constructor;

  return {
    pairs: aggregate ? [{ value: body.arg }] : [],
    aggregate,
    output: aggregate?.output,
    absentOnNull: body.absent_on_null === true,
    array: false,
  };
}

function removeNulls(shape: JsonShape): JsonShape {
  return shape.kind === "array" ? { ...shape, elements: BUILT } : shape;
}

function toAbsentOnNull(field: JsonField): JsonField {
  return field.nullability.kind === "nullable" || canBeJsonNull(field.shape)
    ? { ...field, optional: true, nullability: BUILT }
    : field;
}

function canBeJsonNull(shape: JsonShape): boolean {
  return listMembers(shape).some((member) => NULLABLE_KINDS.has(member.kind));
}

function setKeysOptional(shape: JsonShape): JsonShape {
  if (shape.kind !== "object") {
    return shape;
  }

  return { ...shape, fields: shape.fields.map((each) => ({ ...each, optional: true })) };
}

function widenShape(shape: JsonShape): JsonShape {
  switch (shape.kind) {
    case "union":
      return buildUnion(shape.members.map(widenShape));
    case "literal":
      return { kind: "leaf", leaf: toJsonLeaf(shape.value), from: shape.from };
    default:
      return shape;
  }
}

function mergeRepeatedKeys(fields: readonly JsonField[]): readonly JsonField[] {
  const keys = [...new Set(fields.map((field) => field.key))];
  return keys.map((key) => fields.filter((field) => field.key === key).reduce(mergeFields));
}

function mergeFields(earlier: JsonField, later: JsonField): JsonField {
  if (!later.optional) {
    return later;
  }

  return {
    ...later,
    shape: buildUnion([earlier.shape, later.shape]),
    nullability: mergeNullabilities([earlier.nullability, later.nullability]),
    optional: earlier.optional,
  };
}

function mergeNullabilities(inputs: readonly Nullability[]): Nullability {
  return expressionNullability.mergeNullability({
    nullClass: "all-args",
    rule: "json-array-nonnull-with-nonnull-elements",
    inputs,
  });
}

function mergeDocuments(left: JsonShape, right: JsonShape): JsonShape | null {
  if (left.kind === "array" && right.kind === "array") {
    const element = buildUnion([left.element, right.element]);
    return listOf(element, mergeNullabilities([left.elements, right.elements]));
  }

  if (left.kind !== "object" || right.kind !== "object" || right.open) {
    return null;
  }

  const fields = [...left.fields, ...listHiddenFields(left, right.fields), ...right.fields];
  return { kind: "object", fields: mergeRepeatedKeys(fields), open: left.open };
}

function readKey(read: KeyRead, step: Omit<ReadKeyOptions, "shape">): KeyRead | null {
  const objects = listMembers(read.shape).filter((member) => !EMPTY_KINDS.has(member.kind));

  const found = objects
    .map((shape) => readMember({ ...step, shape }))
    .filter((each) => each !== null);

  if (found.length < objects.length) {
    return null;
  }

  const present = [read.present, resolveFilled(read), ...found.map((each) => each.present)];

  return {
    shape: buildUnion([MISSING, ...found.map((each) => each.shape)]),
    present: mergeNullabilities(present),
    filled: mergeNullabilities(found.map((each) => each.filled)),
  };
}

function readMember({ shape, key, fromPath }: ReadKeyOptions): KeyRead | null {
  if (shape.kind === "array" && isArrayIndex(key, fromPath)) {
    return { shape: shape.element, present: MISSING_KEY, filled: shape.elements };
  }

  if (shape.kind !== "object") {
    return null;
  }

  const field = shape.fields.find((each) => each.key === key);

  if (field === undefined) {
    return shape.open === false ? FORBIDDEN_KEY : null;
  }

  const present = field.optional ? MISSING_KEY : BUILT;
  return { shape: field.shape, present, filled: field.nullability };
}

function resolveFilled({ shape, filled }: KeyRead): Nullability {
  return canBeJsonNull(shape) ? UNPROVEN : filled;
}

function addNull(shape: JsonShape, filled: Nullability): JsonShape {
  return filled.kind === "nullable" ? buildUnion([shape, NULL_SHAPE]) : shape;
}

function listHiddenFields(
  { fields, open }: ObjectShape,
  added: readonly JsonField[],
): readonly JsonField[] {
  const known = new Set(fields.map((field) => field.key));
  const hidden = added.filter((field) => open && field.optional && !known.has(field.key));
  return hidden.map((field) => ({ ...field, shape: ANY }));
}

function removeKeys(shape: JsonShape, keys: readonly string[] | null): JsonShape | null {
  if (shape.kind !== "object" || keys === null) {
    return null;
  }

  const fields = shape.fields.filter(({ key }) => !keys.includes(key));
  return { kind: "object", fields, open: shape.open };
}

function findOutward<T>(
  scope: ExpressionScope | null,
  pick: (scope: ExpressionScope) => T | undefined,
) {
  for (let at = scope; at !== null; at = at.outer) {
    const found = pick(at);

    if (found !== undefined) {
      return [at, found] as const;
    }
  }

  return null;
}

function toRowsBeforeGrouping(scope: ExpressionScope, call: AggregateSyntax): ExpressionScope {
  const { query } = scope;

  if (call.over !== undefined) {
    return scope;
  }

  const groupClause = (query.groupClause ?? []).filter((by) => {
    return ast.unwrap(by, "GroupingSet") === undefined;
  });

  const rows = { ...query, groupClause };
  return { ...scope, query: rows, aggregateInputOf: rows };
}

function findBuiltinConstructor(scope: ExpressionScope, call: FuncCall) {
  return findConstructorName({
    catalog: scope.catalog,
    call,
    resolvesToBuiltin: () => scope.builtins.isBuiltinCall(scope, call),
  });
}
