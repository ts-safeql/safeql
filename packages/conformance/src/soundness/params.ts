import type { Oid } from "@ts-safeql/engine";
import type { ReservedSql } from "../db.ts";
import { type SeedColumn, SEED_TYPES } from "../seed/catalog.ts";

interface TypeRow {
  readonly oid: number;
  readonly type: string;
  readonly category: string | null;
  readonly kind: string | null;
  readonly base: string | null;
  readonly is_array: boolean;
  readonly element: string | null;
  readonly labels: string[];
}

interface ParamType {
  readonly oid: Oid;
  readonly column: SeedColumn;
}

export async function loadParamTypes(
  connection: ReservedSql,
  oids: readonly Oid[],
): Promise<Map<Oid, ParamType>> {
  if (oids.length === 0) {
    return new Map();
  }

  const rows = await connection.unsafe<TypeRow[]>(TYPES_QUERY, [[...new Set(oids)]]);
  return new Map(rows.map((row) => [row.oid, toParamType(row)]));
}

const TYPES_QUERY = `
  with recursive ${SEED_TYPES}
  select seed_type.type_oid::int as oid,
         format_type(seed_type.type_oid, null) as type,
         seed_type.category,
         seed_type.kind,
         seed_type.base,
         seed_type.is_array,
         seed_type.element,
         seed_type.labels
    from seed_type
   where seed_type.type_oid = any ($1::oid[])`;

function toParamType(row: TypeRow): ParamType {
  return {
    oid: row.oid,
    column: {
      name: row.type,
      type: row.type,
      category: row.category ?? "",
      kind: row.kind ?? "",
      base: row.base ?? "",
      isArray: row.is_array,
      element: row.element ?? "",
      labels: row.labels,
      skipped: false,
      notNull: false,
      constraintLiterals: [],
    },
  };
}
