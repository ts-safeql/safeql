import { describe, expect, it } from "vitest";
import type { CatalogSnapshot, Nullability } from "../src/index";
import {
  OID,
  SNAPSHOT,
  buildComputedColumn,
  buildDescribedReply,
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

  it("should treat a number cast to text as an object key, never an array index", () => {
    // ARRANGE
    const queries = [`select '{"1": 1}'::jsonb ->> 1::text`, `select '[1, 2]'::jsonb ->> 1::text`];

    // ACT
    const result = queries.map((sql) => resolveKind(sql, SNAPSHOT));

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable"]);
  });
});

function resolveKind(sql: string, snapshot: CatalogSnapshot): Nullability["kind"] {
  const [column] =
    resolveAnalysis({
      sql,
      main: buildDescribedReply(buildComputedColumn("v", OID.text)),
      settings: { snapshot },
    }).columns ?? [];

  return column.nullability.kind;
}
