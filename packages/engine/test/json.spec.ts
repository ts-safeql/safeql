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
  buildComputedColumn,
  buildDescribedReply,
  buildFunctionRow,
  buildCatalog,
} from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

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
