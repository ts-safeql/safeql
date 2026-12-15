import type { FuncCall } from "@pgsql/types";
import { ast } from "./ast";
import type { CatalogSnapshotAccessor } from "./catalog";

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

export const JSONB_SCALAR_CAST_NAMES: ReadonlyMap<string, string> = new Map([
  ["bool", "boolean"],
  ["numeric", "numeric"],
  ["int2", "smallint"],
  ["int4", "integer"],
  ["int8", "bigint"],
  ["float4", "real"],
  ["float8", "double precision"],
]);
