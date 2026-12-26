import { describe, expect, it } from "vitest";
import type { CatalogSnapshot, HostReply } from "../src/index";
import {
  OID,
  buildCatalogType,
  buildComputedColumn,
  buildDescribedReply,
  buildCatalog,
  buildCastRow,
  buildFunctionRow,
  buildOperatorRow,
} from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

const USER_OID = 70_000;

describe("built-in resolution", () => {
  it("should cite each built-in call a non-null proof rests on, by position and id", () => {
    // ARRANGE
    const snapshot = buildCatalog({
      functions: [
        buildFunctionRow({
          name: "lower",
          schema: "pg_catalog",
          oid: 870,
          args: [OID.text],
          result: OID.text,
        }),
      ],
      operators: [
        buildOperatorRow({
          name: "||",
          schema: "pg_catalog",
          oid: 654,
          left: OID.text,
          right: OID.text,
          result: OID.text,
        }),
      ],
      casts: [
        buildCastRow({
          source: OID.int4,
          target: OID.int8,
          context: "i",
          method: "f",
          oid: 10_002,
          functionOid: 481,
        }),
      ],
    });

    const sql =
      "select lower(first_name) || '!' as a, id::int8 as b, id is distinct from null as c from member";

    const main = buildDescribedReply(
      buildComputedColumn("a", OID.text),
      buildComputedColumn("b", OID.int8),
      buildComputedColumn("c", OID.bool),
    );

    // ACT
    const columns = resolveAnalysis({ sql, main, settings: { snapshot } }).columns ?? [];
    const nullabilities = columns.map((column) => column.nullability);

    // ASSERT
    expect(nullabilities).toEqual([
      {
        kind: "nonnull",
        proof: {
          kind: "rule",
          rule: "concat-nonnull-with-nonnull-args",
          builtins: [
            { location: 25, id: 654 },
            { location: 7, id: 870 },
          ],
        },
      },
      {
        kind: "nonnull",
        proof: {
          kind: "rule",
          rule: "cast-nonnull-with-nonnull-input",
          builtins: [{ location: 40, id: 481 }],
        },
      },
      {
        kind: "nonnull",
        proof: { kind: "rule", rule: "distinct-test-never-null", builtins: [] },
      },
    ]);
  });

  it("should cite the built-in call a scalar subquery's value rests on", () => {
    // ARRANGE
    const lower = buildFunctionRow({
      name: "lower",
      schema: "pg_catalog",
      oid: 870,
      args: [OID.text],
      result: OID.text,
    });

    const snapshot = buildCatalog({ functions: [lower] });
    const sql = "select (select lower(first_name)) as a from member";
    const main = buildDescribedReply(buildComputedColumn("a", OID.text));

    // ACT
    const columns = resolveAnalysis({ sql, main, settings: { snapshot } }).columns ?? [];
    const nullabilities = columns.map((column) => column.nullability);

    // ASSERT
    expect(nullabilities).toEqual([
      {
        kind: "nonnull",
        proof: {
          kind: "rule",
          rule: "single-row-subquery-nonnull-with-nonnull-value",
          builtins: [{ location: sql.indexOf("lower"), id: 870 }],
        },
      },
    ]);
  });

  it("should cite a built-in call once when a query reads its column twice", () => {
    // ARRANGE
    const lower = buildFunctionRow({
      name: "lower",
      schema: "pg_catalog",
      oid: 870,
      args: [OID.text],
      result: OID.text,
    });

    const snapshot = buildCatalog({ functions: [lower] });

    const sql = "select coalesce(m.a, m.a) as a from (select lower(first_name) as a from member) m";

    // ACT
    const result = resolveNullability(sql, snapshot);

    // ASSERT
    expect(result).toEqual([
      {
        kind: "nonnull",
        proof: {
          kind: "rule",
          rule: "coalesce-nonnull-with-any-nonnull-arg",
          builtins: [{ location: sql.indexOf("lower"), id: 870 }],
        },
      },
    ]);
  });

  it("should cite only the strict calls that narrow each column", () => {
    // ARRANGE
    const sql = "select nickname, id from member where lower(nickname::text) = 'a' and id > 0";

    const main = buildDescribedReply(
      buildComputedColumn("nickname", OID.text),
      buildComputedColumn("id", OID.int4),
    );

    const functions = [
      buildFunctionRow({
        name: "lower",
        schema: "pg_catalog",
        oid: 870,
        args: [OID.text],
        result: OID.text,
      }),
    ];

    const buildCall = (token: string, id: number | null) => {
      return { location: sql.indexOf(token), id };
    };

    // ACT
    const columns = resolveAnalysis({
      sql,
      main,
      settings: { snapshot: buildCatalog({ functions }) },
    }).columns;

    // ASSERT
    expect(columns).toMatchObject([
      {
        nullability: {
          proof: {
            kind: "narrowed",
            by: "where",
            builtins: [buildCall("=", null), buildCall("lower", 870), buildCall("::", null)],
          },
        },
      },
      {
        nullability: { proof: { kind: "narrowed", by: "where", builtins: [buildCall(">", null)] } },
      },
    ]);
  });

  it("should treat a one-argument call with no exact candidate as a possible cast", () => {
    // ARRANGE
    const named = [
      buildCatalogType({ oid: USER_OID, name: "length", overrides: { schema: "public" } }),
    ];

    const functions = [
      buildFunctionRow({
        name: "length",
        schema: "pg_catalog",
        oid: 1317,
        args: [OID.text],
        result: OID.int4,
      }),
      buildFunctionRow({
        name: "length",
        schema: "public",
        oid: USER_OID + 1,
        args: [OID.int4],
        result: OID.int4,
      }),
    ];

    const casts = [buildCastRow({ source: OID.varchar, target: OID.text, context: "i" })];
    const sql = "select length(first_name::varchar) as l from member";

    // ACT
    const [function_] = resolveNullability(sql, buildCatalog({ functions, casts }));
    const [castToType] = resolveNullability(sql, buildCatalog({ functions, casts, types: named }));

    // ASSERT
    expect(function_.kind).toBe("nonnull");
    expect(castToType.kind).toBe("nullable");
  });

  it("should type a parameter cast as nullable through a user cast from its type", () => {
    // ARRANGE
    const userCast = buildCastRow({
      source: OID.text,
      target: OID.int4,
      context: "e",
      method: "f",
      oid: USER_OID + 2,
      functionOid: USER_OID + 3,
    });

    const main: HostReply = {
      kind: "described",
      params: [OID.text],
      columns: [buildComputedColumn("kept", OID.text), buildComputedColumn("converted", OID.int4)],
    };

    // ACT
    const { columns } = resolveAnalysis({
      sql: "select $1::text as kept, $1::int4 as converted",
      main,
      settings: {
        snapshot: buildCatalog({ casts: [userCast] }),
        params: [{ index: 1, nullable: "no" }],
      },
    });

    const kinds = columns?.map((column) => column.nullability.kind);

    // ASSERT
    expect(kinds).toEqual(["nonnull", "nullable"]);
  });
});

function resolveNullability(sql: string, snapshot: CatalogSnapshot) {
  const main = buildDescribedReply(buildComputedColumn("l", OID.int4));
  const { columns } = resolveAnalysis({ sql, main, settings: { snapshot } });
  return columns?.map((column) => column.nullability) ?? [];
}
