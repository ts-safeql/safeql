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

const RELATIONS: readonly CatalogRelation[] = [
  buildTable({
    oid: 70_008,
    name: "drafted",
    notNull: "enforced",
    overrides: { insteadOf: ["insert"] },
  }),
  buildRelation({
    oid: 70_009,
    name: "slogan",
    columns: [
      buildColumn({ number: 1, name: "id", typeOid: OID.int4 }),
      buildColumn({ number: 2, name: "line", typeOid: OID.text, notNull: "checked" }),
    ],
  }),
  ...[
    { name: "checked_member", overrides: { cascadedCheckOption: true } },
    { name: "open_member", overrides: {} },
    { name: "triggered_member", overrides: { insteadOf: ["insert" as const] } },
  ].map(({ name, overrides }, index) => {
    return buildRelation({
      oid: 70_010 + index,
      name,
      columns: [
        buildColumn({ number: 1, name: "id", typeOid: OID.int4, notNull: "none" }),
        buildColumn({ number: 2, name: "nickname", typeOid: OID.text, notNull: "none" }),
      ],
      overrides: {
        kind: "view",
        viewDefinition: "SELECT m.id, m.nickname FROM member m WHERE m.nickname IS NOT NULL",
        ...overrides,
      },
    });
  }),
];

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

const DRAFT_COLUMNS = [
  buildColumn({ number: 1, name: "id", typeOid: OID.int4, notNull: "none" }),
  buildColumn({ number: 2, name: "name", typeOid: OID.text, notNull: "none" }),
];

const INTO_DRAFT = "INSERT INTO team_draft (id, name) VALUES (new.id, new.name)";
const DRAFT_RETURNING = "RETURNING team_draft.id, team_draft.name";

const RULED: readonly CatalogRelation[] = [
  buildRelation({ oid: 70_020, name: "team_draft", columns: DRAFT_COLUMNS }),
  buildRelation({
    oid: 70_021,
    name: "team_draft_filled",
    columns: DRAFT_COLUMNS,
    overrides: { beforeInsertRowTrigger: true },
  }),
  buildRuledTeam({
    oid: 70_022,
    name: "ruled_team",
    rules: [`DO INSTEAD ${INTO_DRAFT} ${DRAFT_RETURNING}`],
  }),
  buildRuledTeam({
    oid: 70_023,
    name: "named_team",
    rules: [
      `DO INSTEAD INSERT INTO team_draft (id, name) VALUES (new.id, 'draft'::text) ${DRAFT_RETURNING}`,
    ],
  }),
  buildRuledTeam({
    oid: 70_024,
    name: "guarded_team",
    rules: [`WHERE (new.id > 0) DO INSTEAD ${INTO_DRAFT} ${DRAFT_RETURNING}`],
  }),
  buildRuledTeam({
    oid: 70_025,
    name: "audited_team",
    rules: [`DO ALSO ${INTO_DRAFT}`, `DO INSTEAD ${INTO_DRAFT} ${DRAFT_RETURNING}`],
  }),
  buildRuledTeam({
    oid: 70_026,
    name: "twice_team",
    rules: [`DO INSTEAD (${INTO_DRAFT}; ${INTO_DRAFT} ${DRAFT_RETURNING})`],
  }),
  buildRuledTeam({
    oid: 70_027,
    name: "filled_team",
    rules: [
      "DO INSTEAD INSERT INTO team_draft_filled (id, name) VALUES (new.id, new.name) RETURNING team_draft_filled.id, team_draft_filled.name",
    ],
  }),
];

const EXTENDED = buildCatalog({ relations: [...RELATIONS, ...RULED, ...PRICED] });

const WALK = "with recursive w (id) as (select id from member union all select id from w)";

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

  it("should type a recursive WITH column as non-null only when its recursive arm's is", () => {
    // ARRANGE
    const statements = [
      "with recursive t (n) as (select 1 union all select n + 1 from t where n < 5) select n from t",
      "with recursive t (n) as (select 1 union all select null::int4 from t where n < 5) select n from t",
      "with recursive t (n, m) as (select 1, 1 union all select m, null::int4 from t where n < 5) select n from t",
    ];

    // ACT
    const result = statements.flatMap((sql) => resolveNullabilities(sql, ["n"]));

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable", "nullable"]);
  });

  it("should type a stored NOT NULL domain column nullable but a cast into it not", () => {
    // ARRANGE
    const statements = [
      "select m.email from member m",
      "select m.nickname::email from member m",
      "select m.email::email from member m",
    ];

    // ACT
    const result = statements.flatMap((sql) => resolveNullabilities(sql, ["email"]));

    // ASSERT
    expect(result).toEqual(["nullable", "nonnull", "nullable"]);
  });

  it("should type RETURNING as nullable for the command an INSTEAD rule rewrites", () => {
    // ARRANGE
    const cases = [
      {
        sql: "insert into drafted (id) values ($1) returning id, new.id as next",
        names: ["id", "next"],
      },
      { sql: "update drafted set id = 1 returning id", names: ["id"] },
    ];

    // ACT
    const result = cases.flatMap(({ sql, names }) => resolveNullabilities(sql, names));

    // ASSERT
    expect(result).toEqual(["nullable", "nullable", "nonnull"]);
  });

  it("should give written values in RETURNING through a one-action INSTEAD rule", () => {
    // ARRANGE
    const cases = [
      {
        sql: "insert into ruled_team (id, name) values (1, 'a') returning name, id",
        names: ["name", "id"],
      },
      {
        sql: "insert into ruled_team (id, name) values ($1, 'a'), (2, 'b') returning *",
        names: ["id", "name"],
      },
      {
        sql: "insert into ruled_team (id, name) select id, first_name from member returning *",
        names: ["id", "name"],
      },
      { sql: "insert into named_team (id) values (1) returning id, name", names: ["id", "name"] },
    ];

    // ACT
    const result = cases.flatMap(({ sql, names }) => resolveNullabilities(sql, names));

    // ASSERT
    expect(result).toEqual([
      "nonnull",
      "nonnull",
      "nullable",
      "nonnull",
      "nonnull",
      "nonnull",
      "nonnull",
      "nonnull",
    ]);
  });

  it("should type RETURNING through an INSTEAD rule as nullable where unproven", () => {
    // ARRANGE
    const cases = [
      { sql: "insert into ruled_team (id) values (1) returning id, name", names: ["id", "name"] },
      {
        sql: "insert into ruled_team (id, name) values (1, default) returning name",
        names: ["name"],
      },
      { sql: "insert into ruled_team default values returning id", names: ["id"] },
      {
        sql: "insert into ruled_team (id, name) values (1, 'a') returning new.id as next",
        names: ["next"],
      },
      ...["guarded_team", "audited_team", "twice_team", "filled_team"].map((name) => ({
        sql: `insert into ${name} (id, name) values (1, 'a') returning id`,
        names: ["id"],
      })),
    ];

    // ACT
    const result = cases.flatMap(({ sql, names }) => resolveNullabilities(sql, names));

    // ASSERT
    expect(result).toEqual([
      "nonnull",
      "nullable",
      "nullable",
      "nullable",
      "nullable",
      "nullable",
      "nullable",
      "nullable",
      "nullable",
    ]);
  });

  it("should type a CYCLE mark set to NULL as nullable", () => {
    // ARRANGE
    const sql = `${WALK} cycle id set is_cycle to null default 'n' using route select is_cycle from w`;

    // ACT
    const result = resolveNullabilities(sql, ["is_cycle"]);

    // ASSERT
    expect(result).toEqual(["nullable"]);
  });

  it("should type RETURNING non-null where the row meets NOT VALID NOT NULL or CHECK", () => {
    // ARRANGE
    const cases = [
      { sql: "insert into member (id) values (1) returning pending_id", names: ["pending_id"] },
      { sql: "update member set first_name = 'a' returning pending_id", names: ["pending_id"] },
      { sql: "insert into slogan (id) values (1) returning line", names: ["line"] },
      { sql: "update slogan set id = 2 returning line", names: ["line"] },
      { sql: "delete from member returning pending_id", names: ["pending_id"] },
      { sql: "select line from slogan", names: ["line"] },
    ];

    // ACT
    const result = cases.flatMap(({ sql, names }) => resolveNullabilities(sql, names));

    // ASSERT
    expect(result).toEqual(["nonnull", "nonnull", "nonnull", "nonnull", "nullable", "nullable"]);
  });

  it("should follow an updatable view's WHERE in RETURNING only under a CHECK OPTION", () => {
    // ARRANGE
    const cases = [
      {
        sql: "insert into open_member (id) values (1) returning id, nickname",
        names: ["id", "nickname"],
      },
      { sql: "update checked_member set id = 2 returning id, nickname", names: ["id", "nickname"] },
      { sql: "delete from open_member returning nickname", names: ["nickname"] },
      { sql: "insert into triggered_member (id) values (1) returning id", names: ["id"] },
    ];

    // ACT
    const result = cases.flatMap(({ sql, names }) => resolveNullabilities(sql, names));

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable", "nonnull", "nonnull", "nonnull", "nullable"]);
  });
});

interface BuildTableOptions {
  readonly oid: Oid;
  readonly name: string;
  readonly notNull: "enforced" | "none";
  readonly overrides?: Partial<CatalogRelation>;
}

function buildTable({ oid, name, notNull, overrides = {} }: BuildTableOptions): CatalogRelation {
  return buildRelation({
    oid,
    name,
    columns: [buildColumn({ number: 1, name: "id", typeOid: OID.int4, notNull })],
    overrides,
  });
}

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

interface BuildRuledTeamOptions {
  readonly oid: Oid;
  readonly name: string;
  readonly rules: readonly string[];
}

function buildRuledTeam({ oid, name, rules }: BuildRuledTeamOptions) {
  return buildRelation({
    oid,
    name,
    columns: [
      buildColumn({ number: 1, name: "id", typeOid: OID.int4 }),
      buildColumn({ number: 2, name: "name", typeOid: OID.text }),
    ],
    overrides: {
      insteadOf: ["insert"],
      insertRules: rules.map(
        (rule) => `CREATE RULE ${name}_rule AS ON INSERT TO public.${name} ${rule};`,
      ),
    },
  });
}

function resolveNullabilities(sql: string, names: readonly string[]) {
  return nullabilitiesIn({ sql, names, snapshot: EXTENDED });
}
