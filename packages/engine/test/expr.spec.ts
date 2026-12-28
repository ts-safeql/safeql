import { describe, expect, it } from "vitest";
import type { FunctionRow, HostReply, Nullability, ParameterTypeFacts } from "../src/index";
import {
  OID,
  buildCatalogType,
  buildColumn,
  buildComputedColumn,
  buildDescribedReply,
  buildFunctionRow,
  buildRelation,
  buildCatalog,
  buildOperatorRow,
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

const OUTER = "from member m left join team t on t.id = m.id";

const COUNT_STAR = [
  buildFunctionRow({
    name: "count",
    schema: "pg_catalog",
    oid: 2803,
    args: [],
    result: OID.int8,
  }),
];

const TIME = 1083;
const INET = 869;
const MACADDR = 829;

const clock = buildRelation({
  oid: 70_001,
  name: "clock",
  columns: [
    buildColumn({ number: 1, name: "at", typeOid: TIME }),
    buildColumn({ number: 2, name: "address", typeOid: INET }),
    buildColumn({ number: 3, name: "device", typeOid: MACADDR }),
    buildColumn({ number: 4, name: "stamp", typeOid: 1114 }),
  ],
});

const typed = buildCatalog({
  relations: [clock],
  types: [
    buildCatalogType({ oid: TIME, name: "time" }),
    buildCatalogType({ oid: INET, name: "inet" }),
    buildCatalogType({ oid: MACADDR, name: "macaddr" }),
    buildCatalogType({ oid: 1114, name: "timestamp" }),
    buildCatalogType({ oid: INT4RANGE, name: "int4range", overrides: { kind: "range" } }),
  ],
});

describe("expression nullability", () => {
  it("should use the described type and any non-null argument for GREATEST or LEAST", () => {
    // ARRANGE
    const sql =
      "select greatest(1::int4, 2::int8), least(nickname, nickname), greatest(nickname, 'x') from member";

    const main = buildDescribedReply(
      buildComputedColumn("a", OID.int8),
      buildComputedColumn("b", OID.text),
      buildComputedColumn("c", OID.text),
    );

    // ACT
    const { columns } = resolveAnalysis({ sql, main });

    // ASSERT
    expect(columns).toMatchObject([
      { type: { kind: "scalar", name: "int8" }, nullability: { kind: "nonnull" } },
      { type: { kind: "scalar", name: "text" }, nullability: { kind: "nullable" } },
      { type: { kind: "scalar", name: "text" }, nullability: { kind: "nonnull" } },
    ]);
  });

  it("should keep missing JSON keys nullable after a non-null input is proven", () => {
    // ARRANGE
    const queries = [
      "select greatest(body, '{}'::jsonb) ->> 'key' from booking",
      "select coalesce(body, '{}'::jsonb) #>> '{key}' from booking",
      "select body ->> 'key' from booking where body is not null",
    ];

    // ACT
    const result = queries.map((sql) => resolveKind(sql, {}));

    // ASSERT
    expect(result).toEqual(["nullable", "nullable", "nullable"]);
  });

  it("should type LIKE, BETWEEN and IN as NULL when any operand is", () => {
    // ARRANGE
    const queries = [
      `select m.first_name like 'a%' as v ${OUTER}`,
      `select m.nickname like 'a%' as v ${OUTER}`,
      `select m.id between 1 and t.id as v ${OUTER}`,
      `select m.id in (1, t.id) as v ${OUTER}`,
    ];

    // ACT
    const result = queries.map((sql) => resolveKind(sql, {}));

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable", "nullable", "nullable"]);
  });

  it("should type row-wise IS [NOT] DISTINCT FROM comparisons as non-null", () => {
    // ARRANGE
    const queries = [
      "select (1, null::int) is not distinct from (1, null::int) as v",
      "select (1, null::int) is not distinct from (1, 2) as v",
      "select (1, null::int) is distinct from (2, 3) as v",
      "select (null::int, null::int) is not distinct from (null::int, null::int) as v",
      "select (id, pending_id) is not distinct from (pending_id, id) as v from member",
    ];

    // ACT
    const result = queries.map((sql) => {
      const { columns } = resolveAnalysis({
        sql,
        main: buildDescribedReply(buildComputedColumn("v", OID.bool)),
      });
      return columns?.[0]?.nullability.kind;
    });

    // ASSERT
    expect(result).toEqual(["nonnull", "nonnull", "nonnull", "nonnull", "nonnull"]);
  });

  it("should type row-wise IS NOT DISTINCT FROM fields with built-in equality despite a user =", () => {
    // ARRANGE
    const snapshot = buildCatalog({
      operators: [
        buildOperatorRow({
          name: "=",
          schema: "pg_catalog",
          oid: 96,
          left: OID.int4,
          right: OID.int4,
          result: OID.bool,
        }),
        buildOperatorRow({
          name: "=",
          schema: "public",
          oid: 70_000,
          left: OID.text,
          right: OID.text,
          result: OID.bool,
        }),
      ],
    });
    const sql = "select (id, pending_id) is not distinct from (pending_id, id) as v from member";

    // ACT
    const { columns } = resolveAnalysis({
      sql,
      main: buildDescribedReply(buildComputedColumn("v", OID.bool)),
      settings: { snapshot },
    });

    // ASSERT
    expect(columns?.[0]?.nullability.kind).toBe("nonnull");
  });

  it("should take a domain's base type overload unless a type is named the same", () => {
    // ARRANGE
    const sql = "select lower(note) as v from booking";

    const functions = [
      buildFunctionRow({
        name: "lower",
        schema: "pg_catalog",
        oid: 870,
        args: [OID.text],
        result: OID.text,
      }),
    ];

    const named = buildCatalog({
      relations: [booking],
      functions,
      types: [buildCatalogType({ oid: 70_000, name: "lower", overrides: { schema: "public" } })],
    });

    // ACT
    const base = resolveNullability(sql, { functions });

    const [shared] =
      resolveAnalysis({
        sql,
        main: buildDescribedReply(buildComputedColumn("v", OID.text)),
        settings: { snapshot: named },
      }).columns ?? [];

    // ASSERT
    expect(base).toEqual({
      kind: "nonnull",
      proof: {
        kind: "rule",
        rule: "lower-nonnull-with-nonnull-args",
        builtins: [{ location: 7, id: 870 }],
      },
    });

    expect(shared?.nullability).toEqual({
      kind: "nullable",
      reason: { kind: "rule", rule: "unlisted-function-can-be-null" },
    });
  });

  it("should treat a whole-row call as a function only if every server has it", () => {
    // ARRANGE
    const queries = [
      "select first_value(m) over () as v from member m",
      "select pg_column_size(m) as v from member m",
      "select pg_column_toast_chunk_id(m) as v from member m",
    ];

    // ACT
    const result = queries.map((sql) => resolveNullability(sql, {}));

    // ASSERT
    expect(result).toEqual([
      {
        kind: "nonnull",
        proof: { kind: "rule", rule: "window-value-nonnull-with-nonnull-args", builtins: [] },
      },
      {
        kind: "nonnull",
        proof: {
          kind: "rule",
          rule: "pg_column_size-nonnull-with-nonnull-args",
          builtins: [{ location: 7, id: null }],
        },
      },
      { kind: "nullable", reason: { kind: "rule", rule: "column-projection-can-be-null" } },
    ]);
  });

  it("should type a parameter as non-null only when its TypeScript type is non-null", () => {
    // ARRANGE
    const sql = "select id = $1 as v from member";
    const nonNullParam: ParameterTypeFacts = { index: 1, nullable: "no" };
    const unknownParam: ParameterTypeFacts = { index: 1, nullable: "unknown" };

    // ACT
    const result = [
      resolveKind(sql, { params: [nonNullParam] }),
      resolveKind(sql, { params: [unknownParam] }),
    ];

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable"]);
  });

  it("should type a cast as non-null on PG 18 only when the catalog rules out jsonb", () => {
    // ARRANGE
    const counted = "select count(*)::int4 as v from booking";
    const coalescedCount = "select coalesce(count(*), 0)::int4 as v from booking";
    const coalescedBody = "select coalesce(body, '1')::int4 as v from booking";
    const known: Analysis = { serverVersion: 180000, functions: COUNT_STAR };

    // ACT
    const result = [
      resolveKind(counted, known),
      resolveKind(coalescedCount, known),
      resolveKind(counted, { serverVersion: 180000 }),
      resolveKind(coalescedBody, { serverVersion: 180000 }),
    ];

    // ASSERT
    expect(result).toEqual(["nonnull", "nonnull", "nullable", "nullable"]);
  });

  it("should type an ordered-set aggregate as jsonb on PG 18 only if its input is", () => {
    // ARRANGE
    const queries = [
      "select percentile_cont(0.5) within group (order by m.id)::int4 as v from member m group by m.first_name",
      "select mode() within group (order by b.body)::int4 as v from booking b group by b.seats",
    ];

    // ACT
    const result = queries.map((sql) => resolveKind(sql, { serverVersion: 180000 }));

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable"]);
  });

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

  it("should type strict never-NULL built-ins as non-null over non-null arguments", () => {
    // ARRANGE
    const sql = [
      "select regexp_split_to_array(first_name, ',') as a, trim_array(moods, 1) as b,",
      "jsonb_pretty(first_name::jsonb) as c, sha256(convert_to(first_name, 'UTF8')) as d,",
      "to_tsvector('english', first_name) as e, broadcast(address) as f,",
      "get_bit(first_name::bytea, 0) as g, bit_count(first_name::bytea) as h, point(1, 2) as i,",
      "regexp_split_to_array(nickname, ',') as j from member, clock",
    ].join(" ");

    const names = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];

    // ACT
    const result = resolveKinds(sql, names);

    // ASSERT
    expect(result).toEqual([...Array.from({ length: 9 }, () => "nonnull"), "nullable"]);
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

function resolveKinds(sql: string, names: readonly string[]) {
  const columns = names.map((name) => buildComputedColumn(name, OID.text));

  const analysis = resolveAnalysis({
    sql,
    main: buildDescribedReply(...columns),
    settings: { snapshot: typed },
  });

  return (analysis.columns ?? []).map((found) => found.nullability.kind);
}
