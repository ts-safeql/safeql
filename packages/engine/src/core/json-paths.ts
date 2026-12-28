import type { A_Const, A_Expr, FuncCall, Node, TypeCast } from "@pgsql/types";
import { ast } from "./ast";
import { toCatalogAccessor, type CatalogSnapshot, type CatalogSnapshotAccessor } from "./catalog";
import { constantLiterals } from "./expr";
import { type Nullability, buildNonnull, buildNullable } from "./rules";
import type { TypedExpression } from "./expr";

export type Key = string | number;
type Evaluated = { readonly value: unknown } | null;

interface FindConstructorNameOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly call: FuncCall;
  readonly resolvesToBuiltin?: (name: string) => boolean;
}

export function findConstructorName({
  catalog,
  call,
  resolvesToBuiltin = () => false,
}: FindConstructorNameOptions): string | null {
  const names = ast.listNames(call.funcname);
  const [schema] = names;
  const name = names.at(-1) ?? "";
  const shadowed = names.length === 1 && catalog.hasUserFunction(name);
  const user = shadowed && !resolvesToBuiltin(name);
  const foreign = names.length > 2 || (names.length === 2 && schema !== "pg_catalog");
  return user || foreign || call.func_variadic !== undefined ? null : name;
}

export const PATH_OPERATORS = new Set(["#>", "#>>"]);
const FIELD_OPERATORS = new Set(["->", "->>"]);
const JSON_CASTS = new Set(["json", "jsonb"]);
const TEXT_CASTS = new Set(["text", "varchar"]);
const TEXT_ARRAY_CASTS = new Set(["_text", "_varchar"]);
const INTEGER_CASTS = new Set(["int2", "int4", "int8"]);
const KEPT_SPACE = /[^\S \t\n\r\v\f]/;
const PROVEN = buildNonnull("constant-json-path-never-null");

function parseJson(text: unknown): Evaluated {
  if (typeof text !== "string") {
    return null;
  }

  try {
    return { value: JSON.parse(text) };
  } catch {
    return null;
  }
}

function evaluateScalar(constant: A_Const | undefined): Evaluated {
  const found = constantLiterals.parseConstant(constant);
  return found === undefined ? null : { value: found.kind === "null" ? null : found.value };
}

function evaluateCast(snapshot: CatalogSnapshot, typeCast: TypeCast): Evaluated {
  const constant = ast.unwrap(typeCast.arg, "A_Const");
  const inner = evaluateScalar(constant);
  const target = findCastTypeName(snapshot, typeCast);

  if (inner === null || inner.value === null) {
    return inner;
  }

  if (JSON_CASTS.has(target)) {
    return parseJson(inner.value);
  }

  if (TEXT_CASTS.has(target)) {
    const isBuiltin = constant?.sval !== undefined || !hasUserCast(snapshot, typeCast);
    return isBuiltin && constant?.fval === undefined ? { value: String(inner.value) } : null;
  }

  return INTEGER_CASTS.has(target) && Number.isInteger(inner.value) ? inner : null;
}

function hasUserCast(snapshot: CatalogSnapshot, typeCast: TypeCast): boolean {
  const catalog = toCatalogAccessor(snapshot);
  const type = catalog.findCastType(typeCast.typeName);
  return type !== null && catalog.hasUserCast(type.oid);
}

function findCastTypeName(snapshot: CatalogSnapshot, typeCast: TypeCast): string {
  return toCatalogAccessor(snapshot).findCastTypeName(typeCast.typeName) ?? "";
}

function evaluate(snapshot: CatalogSnapshot, node: Node | undefined): Evaluated {
  const [key, body] = ast.getEntry(node);

  switch (key) {
    case "A_Const":
      return evaluateScalar(body);
    case "TypeCast":
      return evaluateCast(snapshot, body);
    case "FuncCall":
      return evaluateConstructor(snapshot, body);
    default:
      return null;
  }
}

function evaluateConstructor(snapshot: CatalogSnapshot, call: FuncCall): Evaluated {
  const name = findConstructorName({ catalog: toCatalogAccessor(snapshot), call }) ?? "";
  const args = (call.args ?? []).map((arg) => evaluate(snapshot, arg));

  if (args.includes(null) || !/^jsonb?_build_(object|array)$/.test(name)) {
    return null;
  }

  const values = args.map((arg) => arg?.value);

  if (name.endsWith("array")) {
    return { value: values };
  }

  const keys = values.filter((_, index) => index % 2 === 0);

  if (values.length % 2 === 1 || keys.some((key) => typeof key !== "string")) {
    return null;
  }

  return { value: Object.fromEntries(keys.map((key, index) => [key, values[index * 2 + 1]])) };
}

function parseArrayLiteral(text: unknown): readonly (string | null)[] | null {
  const isPlain = typeof text === "string" && !KEPT_SPACE.test(text);
  const braced = isPlain ? /^\{(.*)\}$/s.exec(text.trim()) : null;
  const [, inner] = braced ?? [];

  if (inner === undefined || inner.trim() === "") {
    return inner === undefined ? null : [];
  }

  const element = /\s*(?:"((?:[^"\\]|\\.)*)"|([^,"{}\\]*[^,"{}\\\s]))\s*(,|$)/y;
  const steps: (string | null)[] = [];

  for (let match = element.exec(inner); match !== null; match = element.exec(inner)) {
    const [, quoted, bare = "", separator] = match;
    steps.push(quoted?.replace(/\\(.)/g, "$1") ?? (/^null$/i.test(bare) ? null : bare));

    if (separator === "") {
      return element.lastIndex === inner.length ? steps : null;
    }
  }

  return null;
}

function evaluateOperand(snapshot: CatalogSnapshot, node: Node | undefined): Evaluated {
  const cast = ast.unwrap(node, "TypeCast");
  const catalog = toCatalogAccessor(snapshot);
  const type = cast?.typeName?.typmods === undefined ? catalog.findCastType(cast?.typeName) : null;
  const isTextArray = type !== null && TEXT_ARRAY_CASTS.has(catalog.toTypeName(type));
  return isTextArray ? evaluateScalar(ast.unwrap(cast?.arg, "A_Const")) : evaluate(snapshot, node);
}

interface ResolvePathOptions {
  readonly snapshot: CatalogSnapshot;
  readonly operator: string;
  readonly right: Node | undefined;
}

export function resolvePath({
  snapshot,
  operator,
  right,
}: ResolvePathOptions): readonly Key[] | null {
  const constant = evaluateOperand(snapshot, right)?.value;

  if (FIELD_OPERATORS.has(operator)) {
    return typeof constant === "string" || typeof constant === "number" ? [constant] : null;
  }

  const elements = ast.unwrap(right, "A_ArrayExpr")?.elements ?? [];
  const evaluated = elements.map((element) => evaluate(snapshot, element)?.value);
  const steps = elements.length > 0 ? evaluated : parseArrayLiteral(constant);
  return steps?.every((item) => typeof item === "string") ? steps : null;
}

interface ListPathKeysOptions {
  readonly snapshot: CatalogSnapshot;
  readonly node: Node | undefined;
  readonly isList: boolean;
}

export function listPathKeys({ snapshot, node, isList }: ListPathKeysOptions) {
  const keys = resolvePath({ snapshot, operator: isList ? "#>" : "->", right: node });
  return keys?.every((key) => typeof key === "string") ? keys : null;
}

export function isArrayIndex(key: Key, fromPath: boolean): boolean {
  return typeof key === "number" || (fromPath && /^-?\d+$/.test(key));
}

interface ApplyStepOptions {
  readonly value: unknown;
  readonly key: Key;
  readonly fromPath: boolean;
}

function applyStep({ value, key, fromPath }: ApplyStepOptions): unknown {
  if (Array.isArray(value)) {
    return isArrayIndex(key, fromPath) ? value.at(Number(key)) : undefined;
  }

  if (typeof value !== "object" || value === null || typeof key !== "string") {
    return undefined;
  }

  const [, found] = Object.entries(value).find(([name]) => name === key) ?? [];
  return found;
}

function evaluateDocument(snapshot: CatalogSnapshot, node: Node | undefined): Evaluated {
  const [key, body] = ast.getEntry(node);

  if (key === "TypeCast") {
    const isJson = JSON_CASTS.has(findCastTypeName(snapshot, body));
    const isSqlNull = ast.unwrap(body.arg, "A_Const")?.isnull === true;
    return isJson && !isSqlNull ? evaluateCast(snapshot, body) : null;
  }

  return key === "FuncCall" ? evaluateConstructor(snapshot, body) : null;
}

export function resolveConstantPathNullability(
  snapshot: CatalogSnapshot,
  expression: A_Expr,
): Nullability | null {
  const found = evaluatePath(snapshot, expression);
  return found === null || found.value === undefined || found.value === null ? null : PROVEN;
}

export function findJsonNullCastName(
  snapshot: CatalogSnapshot,
  expression: Node | undefined,
): string | null {
  const cast = ast.unwrap(expression, "TypeCast");
  const target = cast === undefined ? "" : findCastTypeName(snapshot, cast);
  const name = JSONB_SCALAR_CAST_NAMES.get(target) ?? null;
  const evaluated = evaluateJsonb(snapshot, cast?.arg);
  return evaluated?.value === null ? name : null;
}

export function resolveJsonNullCast(
  snapshot: CatalogSnapshot,
  expression: Node | undefined,
): TypedExpression | null {
  const returnsNull = snapshot.serverVersion >= 180000;
  return returnsNull && findJsonNullCastName(snapshot, expression) !== null ? JSON_NULL : null;
}

export const JSONB_SCALAR_CAST_NAMES: ReadonlyMap<string, string> = new Map([
  ["bool", "boolean"],
  ["numeric", "numeric"],
  ["int2", "smallint"],
  ["int4", "integer"],
  ["int8", "bigint"],
  ["float4", "real"],
  ["float8", "double precision"],
]);

const JSONB_OPERATORS = new Set(["->", "#>"]);

const JSON_NULL: TypedExpression = {
  type: { kind: "null" },
  nullability: buildNullable("jsonb-null-cast-null"),
};

function evaluateJsonb(snapshot: CatalogSnapshot, node: Node | undefined): Evaluated {
  const operation = ast.unwrap(node, "A_Expr");
  const operator = ast.getOperatorName(operation) ?? "";
  const shadowed = toCatalogAccessor(snapshot).hasUserOperator(operator);

  if (operation === undefined) {
    return isJsonbDocument(snapshot, node) ? evaluateDocument(snapshot, node) : null;
  }

  const isPath = JSONB_OPERATORS.has(operator) && !shadowed;
  const isJsonb = isPath && isJsonbDocument(snapshot, operation.lexpr);
  return isJsonb ? evaluatePath(snapshot, operation) : null;
}

function isJsonbDocument(snapshot: CatalogSnapshot, node: Node | undefined): boolean {
  const [key, body] = ast.getEntry(node);

  if (key === "TypeCast") {
    return findCastTypeName(snapshot, body) === "jsonb";
  }

  return key === "FuncCall" && (ast.listNames(body.funcname).at(-1) ?? "").startsWith("jsonb_");
}

function evaluatePath(snapshot: CatalogSnapshot, expression: A_Expr): Evaluated {
  const operator = ast.getOperatorName(expression) ?? "";
  const fromPath = PATH_OPERATORS.has(operator);

  if (!fromPath && !FIELD_OPERATORS.has(operator)) {
    return null;
  }

  const left = evaluateDocument(snapshot, expression.lexpr);
  const keys = resolvePath({ snapshot, operator, right: expression.rexpr });

  if (left === null || keys === null) {
    return null;
  }

  const value = keys.reduce<unknown>(
    (found, key) => applyStep({ value: found, key, fromPath }),
    left.value,
  );

  return { value };
}
