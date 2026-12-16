import { describe, expect, it } from "vitest";
import type { CatalogSnapshot, Nullability } from "../src/index";
import {
  OID,
  SNAPSHOT,
  buildComputedColumn,
  buildDescribedReply,
  buildCatalog,
  buildFunctionRow,
} from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

describe("JSON paths", () => {
  it("should type a constant path into a constant document as non-null at a value", () => {
    // ARRANGE
    const queries = [
      `select '{"a": {"b": 1}}'::jsonb ->> 'a'`,
      `select '{"a": {"b": 1}}'::jsonb #>> '{a,b}'`,
      `select '{"a": [1, 2]}'::json #> array['a', '-1']`,
      `select '[1, 2]'::jsonb -> -2`,
      `select jsonb_build_object('name', 'value') ->> 'name'`,
      `select json_build_array(1, jsonb_build_object('k', true)) #>> '{1,k}'`,
      `select '{"a b": 1}'::jsonb #> '{"a b"}'::text[]`,
    ];

    // ACT
    const result = queries.map((sql) => resolveKind(sql, SNAPSHOT));

    // ASSERT
    expect(result).toEqual(Array(7).fill("nonnull"));
  });

  it("should type a constant path that misses or reaches null as nullable", () => {
    // ARRANGE
    const queries = [
      `select '{}'::jsonb ->> 'x'`,
      `select '{"a": null}'::jsonb ->> 'a'`,
      `select '[1, 2]'::jsonb -> 2`,
      `select '[1]'::jsonb -> '0'`,
      `select '{"0": 1}'::jsonb -> 0`,
      `select '"a"'::jsonb ->> 'a'`,
      `select '{"a": 1}'::jsonb #>> '{a,NULL}'`,
      `select jsonb_build_object('a', null) ->> 'a'`,
    ];

    // ACT
    const result = queries.map((sql) => resolveKind(sql, SNAPSHOT));

    // ASSERT
    expect(result).toEqual(Array(8).fill("nullable"));
  });

  it("should treat a number cast to text as an object key, never an array index", () => {
    // ARRANGE
    const queries = [`select '{"1": 1}'::jsonb ->> 1::text`, `select '[1, 2]'::jsonb ->> 1::text`];

    // ACT
    const result = queries.map((sql) => resolveKind(sql, SNAPSHOT));

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable"]);
  });

  it("should leave the path nullable for a constructor named like a user's function", () => {
    // ARRANGE
    const user = buildFunctionRow({
      name: "jsonb_build_object",
      schema: "public",
      oid: 70_000,
      args: [OID.text, OID.text],
      result: OID.json,
    });

    const snapshot = buildCatalog({ functions: [user] });

    // ACT
    const result = resolveKind("select jsonb_build_object('name', 'value') ->> 'name'", snapshot);

    // ASSERT
    expect(result).toBe("nullable");
  });

  it("should type a cast of a constant JSON null as null from PostgreSQL 18", () => {
    // ARRANGE
    const postgres17 = buildCatalog({ serverVersion: 170000 });
    const postgres18 = buildCatalog({ serverVersion: 180000 });
    const constant = "select ('null'::jsonb)::int4";
    const reached = `select ('{"a": null}'::jsonb -> 'a')::int4`;
    const number = `select ('{"a": 1}'::jsonb -> 'a')::int4`;

    // ACT
    const result = [
      resolveColumn(constant, postgres18),
      resolveColumn(reached, postgres18),
      resolveColumn(constant, postgres17),
      resolveColumn(number, postgres18),
    ].map((column) => column.type.kind);

    // ASSERT
    expect(result).toEqual(["null", "null", "scalar", "scalar"]);
  });
});

function resolveColumn(sql: string, snapshot: CatalogSnapshot) {
  const [column] =
    resolveAnalysis({
      sql,
      main: buildDescribedReply(buildComputedColumn("v", OID.int4)),
      settings: { snapshot },
    }).columns ?? [];

  return column;
}

function resolveKind(sql: string, snapshot: CatalogSnapshot): Nullability["kind"] {
  const [column] =
    resolveAnalysis({
      sql,
      main: buildDescribedReply(buildComputedColumn("v", OID.text)),
      settings: { snapshot },
    }).columns ?? [];

  return column.nullability.kind;
}
