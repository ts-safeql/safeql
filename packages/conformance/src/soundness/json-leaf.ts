import type { JsonShape } from "@ts-safeql/engine";

export const NON_FINITE_NUMBERS: readonly string[] = ["NaN", "Infinity", "-Infinity"];

export function getLeafShape(typeName: string): JsonShape {
  if (typeName === "bool") {
    return { kind: "leaf", leaf: "boolean", from: null };
  }

  if (NUMBER_TYPES.includes(typeName)) {
    return { kind: "leaf", leaf: "number", from: null };
  }

  if (STRING_TYPES.includes(typeName)) {
    return { kind: "leaf", leaf: "string", from: null };
  }

  if (OBJECT_TYPES.includes(typeName)) {
    return { kind: "record", value: { kind: "any", from: null } };
  }

  return { kind: "any", from: null };
}

const NUMBER_TYPES = ["int2", "int4", "int8", "float4", "float8", "numeric"];

export const STRING_TYPES: readonly string[] = [
  "aclitem",
  "bit",
  "box",
  "bpchar",
  "bytea",
  "char",
  "cid",
  "cidr",
  "circle",
  "citext",
  "cube",
  "date",
  "datemultirange",
  "daterange",
  "ean13",
  "ghstore",
  "gtsvector",
  "inet",
  "int4multirange",
  "int4range",
  "int8multirange",
  "int8range",
  "interval",
  "isbn",
  "isbn13",
  "ismn",
  "ismn13",
  "issn",
  "issn13",
  "jsonpath",
  "line",
  "lquery",
  "lseg",
  "ltree",
  "ltree_gist",
  "ltxtquery",
  "macaddr",
  "macaddr8",
  "money",
  "name",
  "nummultirange",
  "numrange",
  "oid",
  "path",
  "pg_brin_bloom_summary",
  "pg_brin_minmax_multi_summary",
  "pg_dependencies",
  "pg_lsn",
  "pg_mcv_list",
  "pg_ndistinct",
  "pg_node_tree",
  "pg_snapshot",
  "point",
  "polygon",
  "refcursor",
  "regclass",
  "regcollation",
  "regconfig",
  "regdictionary",
  "regnamespace",
  "regoper",
  "regoperator",
  "regproc",
  "regprocedure",
  "regrole",
  "regtype",
  "seg",
  "text",
  "tid",
  "time",
  "timestamp",
  "timestamptz",
  "timetz",
  "tsmultirange",
  "tsquery",
  "tsrange",
  "tstzmultirange",
  "tstzrange",
  "tsvector",
  "txid_snapshot",
  "upc",
  "uuid",
  "varbit",
  "varchar",
  "xid",
  "xid8",
  "xml",
];

const OBJECT_TYPES = ["record", "hstore"];
