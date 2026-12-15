import { describe, expect, it } from "vitest";
import type { CatalogRelation, Oid } from "../src/index";
import {
  OID,
  buildColumn,
  buildComputedColumn,
  buildDescribedReply,
  buildRelation,
  buildCatalog,
} from "../src/core/testing/catalog-fixture";
import {
  resolveAnalysis,
  resolveNullabilities as nullabilitiesIn,
} from "../src/core/testing/engine";

const GENERATED = [
  { name: "doubled", generation: "(quantity * 2)" },
  { name: "filled", generation: "COALESCE(discount, 0)" },
  { name: "discounted", generation: "(quantity - discount)" },
];

const PRICED: readonly CatalogRelation[] = [
  buildPriced({ oid: 70_030, name: "priced", inheritors: [] }),
  buildPriced({ oid: 70_031, name: "priced_parent", inheritors: [70_032] }),
  buildRelation({
    oid: 70_032,
    name: "priced_child",
    columns: [
      buildColumn({ number: 1, name: "quantity", typeOid: OID.int4 }),
      buildColumn({
        number: 2,
        name: "doubled",
        typeOid: OID.int4,
        notNull: "none",
        overrides: { generated: "s", generation: "NULL::integer" },
      }),
    ],
  }),
  buildPriced({ oid: 70_033, name: "priced_remote", inheritors: [], kind: "foreign" }),
];

const EXTENDED = buildCatalog({ relations: PRICED });

describe("relation columns", () => {
  it("should cite no built-in from a generated column, whose positions are elsewhere", () => {
    // ARRANGE
    const sql = "select doubled, quantity * 2 as direct from priced";

    const main = buildDescribedReply(
      buildComputedColumn("doubled", OID.int4),
      buildComputedColumn("direct", OID.int4),
    );

    // ACT
    const columns = resolveAnalysis({ sql, main, settings: { snapshot: EXTENDED } }).columns ?? [];
    const nullabilities = columns.map((column) => column.nullability);

    // ASSERT
    expect(nullabilities).toEqual([
      {
        kind: "nonnull",
        proof: { kind: "rule", rule: "arithmetic-nonnull-with-nonnull-args", builtins: [] },
      },
      {
        kind: "nonnull",
        proof: {
          kind: "rule",
          rule: "arithmetic-nonnull-with-nonnull-args",
          builtins: [{ location: 25, id: null }],
        },
      },
    ]);
  });

  it("should type set-returning FROM functions non-null only over non-null input", () => {
    // ARRANGE
    const statements = [
      "select g from generate_series(1, 3) g",
      "select u from unnest(array[1, 2]) u",
      "select u from unnest(array[1, null]) u",
      "select u from unnest('{1,2}'::int4[]) u",
      "select u from unnest('{1,NULL}'::int4[]) u",
      "select u.n from unnest(array[1, null]) with ordinality u (v, n)",
      "select u from member m, unnest(m.moods) u",
      "select * from return_nothing()",
    ];

    // ACT
    const result = statements.flatMap((sql) => resolveNullabilities(sql, ["x"]));

    // ASSERT
    expect(result).toEqual([
      "nonnull",
      "nonnull",
      "nullable",
      "nonnull",
      "nullable",
      "nonnull",
      "assumed",
      "nullable",
    ]);
  });
});

interface BuildPricedOptions {
  readonly oid: Oid;
  readonly name: string;
  readonly inheritors: readonly Oid[];
  readonly kind?: CatalogRelation["kind"];
}

function buildPriced({ oid, name, inheritors, kind = "table" }: BuildPricedOptions) {
  const generated = GENERATED.map(({ name: column, generation }, index) => {
    return buildColumn({
      number: index + 3,
      name: column,
      typeOid: OID.int4,
      notNull: "none",
      overrides: { generated: "s", generation },
    });
  });

  return buildRelation({
    oid,
    name,
    columns: [
      buildColumn({ number: 1, name: "quantity", typeOid: OID.int4 }),
      buildColumn({ number: 2, name: "discount", typeOid: OID.int4, notNull: "none" }),
      ...generated,
    ],
    overrides: { kind, inheritors },
  });
}

function resolveNullabilities(sql: string, names: readonly string[]) {
  return nullabilitiesIn({ sql, names, snapshot: EXTENDED });
}
