import { describe, expect, it } from "vitest";
import type {
  CatalogSnapshot,
  Column,
  FunctionRow,
  JsonShape,
  Nullability,
  Oid,
} from "../src/index";
import {
  OID,
  SNAPSHOT,
  buildCatalogType,
  buildColumn,
  buildComputedColumn,
  buildDescribedReply,
  buildFunctionRow,
  buildRelation,
  buildCatalog,
} from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

const HSTORE = 70_000;
const CUBE = 70_001;
const INT_ARRAY = 1007;

const EXTENDED = buildCatalog({
  types: [
    buildCatalogType({ oid: HSTORE, name: "hstore", overrides: { schema: "public" } }),
    buildCatalogType({ oid: CUBE, name: "cube", overrides: { schema: "public" } }),
    buildCatalogType({ oid: INT_ARRAY, name: "_int4", overrides: { element: OID.int4 } }),
  ],
  relations: [
    buildRelation({
      oid: 70_002,
      name: "settings",
      columns: [
        buildColumn({ number: 1, name: "prefs", typeOid: HSTORE }),
        buildColumn({ number: 2, name: "c", typeOid: CUBE }),
      ],
    }),
    buildRelation({
      oid: 70_003,
      name: "member_rows",
      columns: [buildColumn({ number: 1, name: "m", typeOid: 0 })],
      overrides: {
        kind: "view",
        viewDefinition: "SELECT m.*::member AS m FROM member m",
      },
    }),
  ],
});

const MEMBER_ROW = 70_100;
const MEMBER_ROW_DOMAIN = 70_101;
const ANYELEMENT = 2283;
const RECORD = 2249;

const ROW_TYPES = buildCatalog({
  types: [
    buildCatalogType({ oid: ANYELEMENT, name: "anyelement", overrides: { kind: "pseudo" } }),
    buildCatalogType({ oid: RECORD, name: "record", overrides: { kind: "pseudo" } }),
    buildCatalogType({
      oid: MEMBER_ROW,
      name: "member",
      overrides: {
        schema: "public",
        kind: "composite",
        relation: OID.member,
      },
    }),
    buildCatalogType({
      oid: 70_102,
      name: "team",
      overrides: { schema: "public", kind: "composite", relation: OID.team },
    }),
    buildCatalogType({
      oid: MEMBER_ROW_DOMAIN,
      name: "member_row",
      overrides: {
        schema: "public",
        kind: "domain",
        domainBase: MEMBER_ROW,
      },
    }),
  ],
});

describe("JSON shapes", () => {
  it("should type an object over grouping-set columns as NULL only as a grouping key", () => {
    // ARRANGE
    const queries = [
      "select jsonb_build_object('n', m.first_name) from member m group by grouping sets ((m.first_name), (m.id))",
      "select jsonb_build_object('n', m.first_name) from member m group by grouping sets ((m.first_name, m.id), ())",
      "select jsonb_build_object('n', m.first_name) from member m group by grouping sets ((jsonb_build_object('n', m.first_name)), ())",
      "select jsonb_build_object('n', m.first_name) as j from member m group by grouping sets ((1), ())",
    ];

    // ACT
    const result = queries.map((sql) => resolveColumn({ sql }).nullability.kind);

    // ASSERT
    expect(result).toEqual(["nonnull", "nonnull", "nullable", "nullable"]);
  });

  it("should build a CASE arm's object from the columns its WHEN proved non-null", () => {
    // ARRANGE
    const queries = [
      "select case when m.nickname is null then to_jsonb(m.first_name) else jsonb_build_object('nick', m.nickname) end from member m",
      "select case when m.nickname is not null then jsonb_build_object('nick', m.nickname) end from member m",
      "select case m.nickname when m.first_name then jsonb_build_object('nick', m.nickname) end from member m",
    ];

    // ACT
    const result = queries.map((sql) => resolveShape({ sql }));

    // ASSERT
    expect(result).toEqual([
      "string | { nick: string }",
      "{ nick: string }",
      "{ nick: string | null }",
    ]);
  });

  it("should prove an outer-joined row non-null when a CASE arm proves one column", () => {
    // ARRANGE
    const sql =
      "select case when o.id is not null then jsonb_build_object('name', o.first_name, 'nick', o.nickname) end from member m left join member o on o.id > m.id";

    // ACT
    const result = resolveShape({ sql });

    // ASSERT
    expect(result).toBe("{ name: string; nick: string | null }");
  });

  it("should keep a whole row read through a derived table, WITH or view non-null", () => {
    // ARRANGE
    const row =
      "{ id: number; first_name: string; nickname: string | null; mood: string | null; email: string | null; moods: (string)[]; pending_id: number | null }";

    // ACT
    const result = [
      resolveShape({
        sql: "select jsonb_agg(x.m) from (select m from member m) x",
        snapshot: EXTENDED,
      }),
      resolveShape({
        sql: "with w as (select m from member m) select jsonb_agg(w.m) from w",
        snapshot: EXTENDED,
      }),
      resolveShape({ sql: "select jsonb_agg(v.m) from member_rows v", snapshot: EXTENDED }),
      resolveShape({
        sql: "select jsonb_agg(x.m) from team t left join (select m from member m) x on true",
        snapshot: EXTENDED,
      }),
    ];

    // ASSERT
    expect(result).toEqual([`(${row})[]`, `(${row})[]`, `(${row})[]`, `(${row} | null)[]`]);
  });

  it("should build SQL-standard JSON constructors as jsonb_build_*, minus ABSENT NULLs", () => {
    // ARRANGE
    const queries = [
      "select JSON_OBJECT('id': m.id, 'nick': m.nickname) from member m",
      "select JSON_OBJECT('id': m.id, 'nick': m.nickname ABSENT ON NULL) from member m",
      "select JSON_ARRAY(m.id, m.nickname) from member m",
      "select JSON_ARRAY(m.id, m.nickname NULL ON NULL) from member m",
      "select JSON_ARRAYAGG(m.nickname) from member m",
      "select jsonb_build_object('o', JSON_OBJECT('id': m.id RETURNING text)) from member m",
      "select JSON_ARRAY(m.first_name FORMAT JSON) from member m",
    ];

    // ACT
    const result = queries.map((sql) => resolveShape({ sql }));

    // ASSERT
    expect(result).toEqual([
      "{ id: number; nick: string | null }",
      "{ id: number; nick?: string }",
      "(number | string)[]",
      "(number | string | null)[]",
      "(string)[]",
      "{ o: any | null }",
      "no shape",
    ]);
  });

  it("should keep a recursive WITH array's element type and give a JSON array no shape", () => {
    // ARRANGE
    const queries = [
      "with recursive c as (select array[m.id] as ids from member m union all select c.ids || 1 from c) select jsonb_build_object('ids', c.ids) from c",
      "with recursive c as (select jsonb_build_array(m.id) as ids from member m union all select c.ids || '\"x\"' from c) select jsonb_build_object('ids', c.ids) from c",
    ];

    // ACT
    const result = queries.map((sql) => resolveShape({ sql, snapshot: EXTENDED }));

    // ASSERT
    expect(result).toEqual(["{ ids: (number)[] }", "{ ids: any | null }"]);
  });

  it("should give no shape to to_jsonb of a row a user to_jsonb can take", () => {
    // ARRANGE
    const sql = "select to_jsonb(m) from member m";
    const argTypes = [MEMBER_ROW, MEMBER_ROW_DOMAIN, ANYELEMENT, RECORD];

    // ACT
    const result = argTypes.map((argType) => {
      return resolveShape({
        sql,
        snapshot: { ...ROW_TYPES, functions: createUserToJsonb(argType) },
      });
    });

    // ASSERT
    expect(result).toEqual(["no shape", "no shape", "no shape", "no shape"]);
  });
});

interface ResolveShapeOptions {
  readonly sql: string;
  readonly snapshot?: CatalogSnapshot;
}

function resolveShape({ sql, snapshot }: ResolveShapeOptions): string {
  const { type } = resolveColumn({ sql, snapshot });
  return type.kind === "json" && type.shape !== null ? formatShape(type.shape) : "no shape";
}

interface ResolveColumnOptions {
  readonly sql: string;
  readonly snapshot?: CatalogSnapshot;
}

function resolveColumn({ sql, snapshot = SNAPSHOT }: ResolveColumnOptions): Column {
  const [found] =
    resolveAnalysis({
      sql,
      main: buildDescribedReply(buildComputedColumn("j", OID.json)),
      settings: { snapshot },
    }).columns ?? [];

  return found;
}

function formatShape(shape: JsonShape): string {
  switch (shape.kind) {
    case "leaf":
      return shape.leaf;
    case "literal":
      return JSON.stringify(shape.value);
    case "object":
      return `{ ${shape.fields.map((field) => `${field.key}${field.optional === true ? "?" : ""}: ${formatShape(field.shape)}${formatNullSuffix(field.nullability)}`).join("; ")} }`;
    case "array":
      return `(${formatShape(shape.element)}${formatNullSuffix(shape.elements)})[]`;
    case "union":
      return shape.members.map(formatShape).join(" | ");
    case "record":
      return `Record<string, ${formatShape(shape.value)} | null>`;
    default:
      return shape.kind;
  }
}

function formatNullSuffix(nullability: Nullability) {
  return nullability.kind === "nullable" ? " | null" : "";
}

const BUILTIN_TO_JSONB = buildFunctionRow({
  name: "to_jsonb",
  schema: "pg_catalog",
  oid: 3787,
  args: [ANYELEMENT],
  result: 3802,
});

function createUserToJsonb(argType: Oid): readonly FunctionRow[] {
  const user = buildFunctionRow({
    name: "to_jsonb",
    schema: "public",
    oid: 90_001,
    args: [argType],
    result: OID.text,
  });

  return [BUILTIN_TO_JSONB, user];
}
