import { describe, expect, it } from "vitest";
import type { CatalogCheck, CatalogSnapshot, DescribedColumn, SqlType } from "../src/index";
import {
  OID,
  OPTIONS,
  buildCatalogType,
  buildColumn,
  buildDescribedReply,
  buildRelation,
  buildStoredColumn,
  buildCatalog,
} from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

const BPCHAR = 1042;
const PLAN = 70_100;

const plan = buildRelation({
  oid: PLAN,
  name: "plan",
  columns: [
    buildColumn({ number: 1, name: "tier", typeOid: OID.varchar, notNull: "none" }),
    buildColumn({ number: 2, name: "code", typeOid: BPCHAR, notNull: "none" }),
  ],
});

const CHECKS: readonly CatalogCheck[] = [
  buildColumnCheck({
    relation: OID.member,
    column: 2,
    definition: "CHECK ((first_name = ANY (ARRAY['ann'::text, 'bob'::text])))",
  }),
  buildColumnCheck({
    relation: OID.member,
    column: 3,
    definition: "CHECK ((length(nickname) > 1))",
  }),
  {
    relation: 0,
    column: 0,
    domain: OID.email,
    definition: "CHECK (((VALUE = 'a@x.io'::text) OR (VALUE = 'b@x.io'::text)))",
  },
  buildColumnCheck({
    relation: PLAN,
    column: 1,
    definition: `CHECK (((tier)::text = ANY ((ARRAY['gold'::character varying, 'silver'::character varying])::text[])))`,
  }),
  buildColumnCheck({
    relation: PLAN,
    column: 2,
    definition: "CHECK ((code = ANY (ARRAY['a'::bpchar, 'b'::bpchar])))",
  }),
];

const CHECKED = buildCatalog({
  checks: CHECKS,
  relations: [plan],
  types: [buildCatalogType({ oid: BPCHAR, name: "bpchar" })],
});

describe("CHECK constraint unions", () => {
  it("should type a column a CHECK keeps to listed strings as their union", () => {
    // ARRANGE
    const cases: ResolveTypeOptions[] = [
      {
        sql: "select first_name from member",
        column: buildStoredColumn({
          name: "first_name",
          typeOid: OID.text,
          table: OID.member,
          columnNumber: 2,
        }),
      },
      {
        sql: "select tier from plan",
        column: buildStoredColumn({
          name: "tier",
          typeOid: OID.varchar,
          table: PLAN,
          columnNumber: 1,
        }),
      },
      {
        sql: "select email from member",
        column: buildStoredColumn({
          name: "email",
          typeOid: OID.text,
          table: OID.member,
          columnNumber: 5,
        }),
      },
    ];

    // ACT
    const result = cases.map((options) => listLabels(resolveType(options)));

    // ASSERT
    expect(result).toEqual([
      ["ann", "bob"],
      ["gold", "silver"],
      ["a@x.io", "b@x.io"],
    ]);
  });

  it("should narrow two CHECK lists on one column to the strings both allow", () => {
    // ARRANGE
    const snapshot = {
      ...CHECKED,
      checks: [
        ...CHECKS,
        buildColumnCheck({
          relation: OID.member,
          column: 2,
          definition: "CHECK (((first_name = 'ann'::text) OR (first_name = 'cy'::text)))",
        }),
      ],
    };

    const column = buildStoredColumn({
      name: "first_name",
      typeOid: OID.text,
      table: OID.member,
      columnNumber: 2,
    });

    // ACT
    const result = resolveType({ sql: "select first_name from member", column, snapshot });
    const labels = listLabels(result);

    // ASSERT
    expect(labels).toEqual(["ann"]);
  });
});

interface BuildColumnCheckOptions {
  readonly relation: number;
  readonly column: number;
  readonly definition: string;
}

function buildColumnCheck({ relation, column, definition }: BuildColumnCheckOptions): CatalogCheck {
  return { relation, column, domain: 0, definition };
}

interface ResolveTypeOptions {
  readonly sql: string;
  readonly column: DescribedColumn;
  readonly snapshot?: CatalogSnapshot;
  readonly checkUnions?: boolean;
}

function resolveType({
  sql,
  column,
  snapshot = CHECKED,
  checkUnions = true,
}: ResolveTypeOptions): SqlType {
  const options = { ...OPTIONS, checkUnions };

  const [result] =
    resolveAnalysis({ sql, main: buildDescribedReply(column), settings: { snapshot, options } })
      .columns ?? [];

  return result.type;
}

function listLabels(type: SqlType): readonly (string | number | boolean)[] | string {
  switch (type.kind) {
    case "literal":
      return [type.value];
    case "union":
      return type.members.flatMap((member) => listLabels(member));
    case "scalar":
      return type.name;
    default:
      return type.kind;
  }
}
