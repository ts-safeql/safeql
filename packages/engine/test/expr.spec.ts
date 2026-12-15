import { describe, expect, it } from "vitest";
import type { FunctionRow, HostReply, Nullability, ParameterTypeFacts } from "../src/index";
import {
  OID,
  buildCatalogType,
  buildColumn,
  buildComputedColumn,
  buildDescribedReply,
  buildRelation,
  buildCatalog,
} from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

const INT4RANGE = 3904;
const JSONB = 3802;

const booking = buildRelation({
  oid: 60_002,
  name: "booking",
  columns: [
    buildColumn({ number: 1, name: "seats", typeOid: INT4RANGE }),
    buildColumn({ number: 2, name: "note", typeOid: OID.email }),
    buildColumn({ number: 3, name: "body", typeOid: JSONB }),
  ],
});

interface Analysis {
  readonly reply?: HostReply;
  readonly params?: readonly ParameterTypeFacts[];
  readonly serverVersion?: number;
  readonly functions?: readonly FunctionRow[];
}

describe("expression nullability", () => {
  it("should type EXISTS and constructors non-null, subscripts and CURRENT_SCHEMA not", () => {
    // ARRANGE
    const queries = [
      "select array[nickname] as v from member",
      "select row(nickname) as v from member",
      "select exists (select 1) as v from member",
      "select current_date as v from member",
      "select current_schema as v from member",
      "select moods[1] as v from member",
    ];

    // ACT
    const result = queries.map((sql) => resolveKind(sql, {}));

    // ASSERT
    expect(result).toEqual(["nonnull", "nonnull", "nonnull", "nonnull", "nullable", "nullable"]);
  });

  it("should type JSON_OBJECT and JSON_ARRAY as non-null, except over a query", () => {
    // ARRANGE
    const queries = [
      "select json_object('k': nickname returning text) as v from member",
      "select json_array(nickname returning text) as v from member",
      "select json_array(select nickname from member returning text) as v",
    ];

    // ACT
    const result = queries.map((sql) => resolveKind(sql, {}));

    // ASSERT
    expect(result).toEqual(["nonnull", "nonnull", "nullable"]);
  });
});

function buildSnapshotOn(serverVersion: number, functions: readonly FunctionRow[]) {
  return buildCatalog({
    serverVersion,
    functions,
    relations: [booking],
    types: [
      buildCatalogType({ oid: INT4RANGE, name: "int4range", overrides: { kind: "range" } }),
      buildCatalogType({ oid: JSONB, name: "jsonb" }),
    ],
  });
}

function resolveNullability(sql: string, analysis: Analysis): Nullability {
  const {
    reply = buildDescribedReply(buildComputedColumn("v", OID.text)),
    params,
    functions = [],
  } = analysis;

  const snapshot = buildSnapshotOn(analysis.serverVersion ?? 170000, functions);

  const [found] =
    resolveAnalysis({ sql, main: reply, settings: { snapshot, params } }).columns ?? [];

  return found.nullability;
}

function resolveKind(sql: string, analysis: Analysis): Nullability["kind"] {
  return resolveNullability(sql, analysis).kind;
}
