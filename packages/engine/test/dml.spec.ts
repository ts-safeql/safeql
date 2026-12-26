import { describe, expect, it } from "vitest";
import type { CatalogType, HostReply, ParameterTypeFacts } from "../src/index";
import {
  OID,
  buildCatalogType,
  buildColumn,
  buildFunctionRow,
  buildRelation,
  buildCatalog,
} from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

const NOT_NULL_DOMAIN = 70_001;
const MEMBER_INPUT = 80_000;

const RELATIONS = [
  buildRelation({
    oid: MEMBER_INPUT,
    name: "member_input",
    columns: [
      buildColumn({
        number: 1,
        name: "id",
        typeOid: OID.int4,
        notNull: "enforced",
        overrides: { default: "expression" },
      }),
      buildTextColumn(2, "first_name"),
      buildTextColumn(3, "last_name"),
      buildColumn({ number: 4, name: "nickname", typeOid: OID.text, notNull: "none" }),
    ],
  }),
];

const TYPES = [
  buildPublicType({
    oid: NOT_NULL_DOMAIN + 1,
    name: "member_input",
    overrides: {
      kind: "composite",
      relation: MEMBER_INPUT,
    },
  }),
];

const UPPER = buildFunctionRow({
  name: "upper",
  schema: "pg_catalog",
  oid: 871,
  args: [OID.text],
  result: OID.text,
});

const CATALOG = buildCatalog({ relations: RELATIONS, types: TYPES, functions: [UPPER] });

describe("INSERT diagnostics", () => {
  it("should fill an unknown count of columns for a positional SELECT with a star", () => {
    // ARRANGE
    const sql = "insert into member_input select * from member_input";

    // ACT
    const headlines = listMessageHeadlines(sql);

    // ASSERT
    expect(headlines).toEqual([]);
  });

  it("should expand a composite star to its type's columns", () => {
    // ARRANGE
    const whole = "insert into member_input values ((row(1, 'a', 'b', null)::member_input).*)";

    const partial =
      "insert into member_input (id, first_name, last_name) values ((row(1, 'a')).*, default)";

    // ACT
    const headlinesFromWhole = listMessageHeadlines(whole);
    const headlinesFromPartial = listMessageHeadlines(partial);

    // ASSERT
    expect(headlinesFromWhole).toEqual([]);

    expect(headlinesFromPartial).toEqual([
      'null value in column "last_name" violates not-null constraint',
    ]);
  });

  it("should end the check of a row at a composite star of unknown width", () => {
    // ARRANGE
    const sql = "insert into member_input values ((select m from member_input m).*)";

    // ACT
    const headlines = listMessageHeadlines(sql);

    // ASSERT
    expect(headlines).toEqual([]);
  });

  it("should resolve a schema-qualified target in that schema", () => {
    // ARRANGE
    const known = "insert into public.member_input (first_name) values ('a')";
    const unknown = "insert into other.member_input (first_name) values ('a')";

    // ACT
    const headlinesFromKnown = listMessageHeadlines(known);
    const headlinesFromUnknown = listMessageHeadlines(unknown);

    // ASSERT
    expect(headlinesFromKnown).toEqual([
      'null value in column "last_name" violates not-null constraint',
    ]);

    expect(headlinesFromUnknown).toEqual([]);
  });
});

describe("RETURNING", () => {
  it("should return a nullable column as non-null when its parameter can't be null", () => {
    // ARRANGE
    const statements = [
      "insert into member_input (first_name, last_name, nickname) values ('a', 'b', $1) returning nickname",
      "update member_input set nickname = $1 where id = 1 returning nickname",
    ];

    // ACT
    const nonNull = statements.map((sql) => resolveReturned(sql, "no")?.kind);
    const nullable = statements.map((sql) => resolveReturned(sql, "yes")?.kind);

    // ASSERT
    expect(nonNull).toEqual(["nonnull", "nonnull"]);
    expect(nullable).toEqual(["nullable", "nullable"]);
  });

  it("should cite the built-in calls that make a written value non-null", () => {
    // ARRANGE
    const statements = [
      "insert into member_input (first_name, last_name, nickname) values ('a', 'b', upper('c')) returning nickname",
      "update member_input set nickname = upper(first_name) where id = 1 returning nickname",
    ];

    // ACT
    const proofs = statements.map((sql) => resolveReturned(sql, "unknown"));

    // ASSERT
    expect(proofs).toMatchObject(
      statements.map((sql) => ({
        kind: "nonnull",
        proof: { by: "write", builtins: [{ location: sql.indexOf("upper"), id: UPPER.oid }] },
      })),
    );
  });
});

interface BuildPublicTypeOptions {
  readonly oid: number;
  readonly name: string;
  readonly overrides: Partial<CatalogType>;
}

function buildPublicType({ oid, name, overrides }: BuildPublicTypeOptions): CatalogType {
  const domain = { schema: "public", kind: "domain", domainBase: OID.text } as const;
  return buildCatalogType({ oid, name, overrides: { ...domain, ...overrides } });
}

function buildTextColumn(number: number, name: string) {
  return buildColumn({ number, name, typeOid: OID.text, notNull: "enforced", overrides: {} });
}

function resolveReturned(sql: string, nullable: ParameterTypeFacts["nullable"]) {
  const column = { name: "nickname", typeOid: OID.text, tableOid: MEMBER_INPUT, columnNumber: 4 };
  const main: HostReply = { kind: "described", params: [OID.text], columns: [column] };
  const settings = { snapshot: CATALOG, params: [{ index: 1, nullable }] };
  const [returned] = resolveAnalysis({ sql, main, settings }).columns ?? [];
  return returned?.nullability;
}

function listMessageHeadlines(sql: string): string[] {
  return listStatementMessages(sql).map((message) => message.replace(/\n.*/s, ""));
}

function listStatementMessages(sql: string): string[] {
  return collectDiagnostics(sql).map((entry) => entry.message);
}

function collectDiagnostics(sql: string) {
  const main = { kind: "described", params: [], columns: null } as const;
  return resolveAnalysis({ sql, main, settings: { snapshot: CATALOG } }).diagnostics;
}
