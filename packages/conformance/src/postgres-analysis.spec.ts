import type {
  BuiltinCall,
  Column,
  Nullability,
  UnitOutcome,
  ResolvedCall,
} from "@ts-safeql/engine";
import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { EngineAdapter } from "./engine-adapter.ts";
import { PostgresAnalysisReader } from "./postgres-analysis.ts";
import { SERVER_URL, runWithSetupDatabase } from "./test-database.ts";

const SETUP = dedent`
  create table member (id int primary key, first_name text not null);
  create table team (id int primary key, name text not null);
  create view named_member as select id, first_name from member;
  create function shout(value text) returns text language sql as $$ select upper(value) $$;
`;

describe("PostgresAnalysisReader", { skip: SERVER_URL === undefined }, () => {
  it("should find the engine agreeing with Postgres's analysis", async () => {
    // ARRANGE
    const sql = dedent`
      select m.first_name, shout(m.first_name) as loud, upper(t.name) || '!' as team, t.id::text as tid
      from member m left join team t on t.id = m.id
      where t.id > 0
    `;

    // ACT
    const report = await checkSql(sql);

    // ASSERT
    expect(report).toEqual({
      statements: 1,
      cited: 4,
      unchecked: 1,
      builtin: [],
      source: [],
      outerJoin: [],
    });
  });

  it("should check nullable aggregates, nested JSON and window calls", async () => {
    // ARRANGE
    const sql = dedent`
      select sum(id), json_agg(json_build_object('name', upper(first_name))),
             row_number() over (), count(*) over ()
      from member
    `;

    // ACT
    const report = await checkSql(sql);

    // ASSERT
    expect(report).toEqual({
      statements: 1,
      cited: 7,
      unchecked: 0,
      builtin: [],
      source: [],
      outerJoin: [],
    });
  });

  it("should detect an incorrect aggregate owner, window kind or JSON function", async () => {
    // ARRANGE
    const sql = "select sum(id), count(*) over (), shout('x') from member";

    // ACT
    const report = await checkOutcome({
      sql,
      columns: () => [],
      calls: [
        { kind: "aggregate", location: sql.indexOf("sum"), id: null, levelsUp: 1 },
        { kind: "window", location: sql.indexOf("count"), id: null },
        { kind: "json", location: sql.indexOf("shout"), id: null },
      ],
    });

    // ASSERT
    expect(report.builtin).toEqual([
      expect.stringContaining("aggregate built-in at level 1"),
      expect.stringContaining("window built-in"),
      expect.stringContaining("json built-in"),
    ]);
  });

  it("should report a cited built-in Postgres resolves to user code or another call", async () => {
    // ARRANGE
    const sql = "select shout('a') as loud, upper('a') as up";

    // ACT
    const report = await checkOutcome({
      sql,
      columns: () => [buildRuleProof({ location: 7, id: null }), buildRuleProof(LOWER_AT_27)],
    });

    // ASSERT
    expect(report.builtin).toEqual([
      expect.stringMatching(
        /^stmt: column 1 \(v1\) cites a built-in at 7 "shout\('a'\) as loud, uppe", Postgres picks \d+$/,
      ),
      `stmt: column 2 (v2) cites built-in 870 at 27 "upper('a') as up", Postgres picks 871`,
    ]);
  });

  it("should count a cast Postgres folds into a constant as unchecked", async () => {
    // ARRANGE
    const sql = "select '{}'::text[] as tags, upper('a') as up";

    // ACT
    const report = await checkSql(sql);

    // ASSERT
    expect(report).toMatchObject({ cited: 1, unchecked: 1, builtin: [] });
  });

  it("should leave the group's connections without the parse tree settings", async () => {
    // ARRANGE
    const sql = "select upper('a') as up";

    // ACT
    const settings = await runWithSetupDatabase({
      name: "postgres-analysis-test",
      setup: SETUP,
      use: async (db) => {
        const statements = [{ id: "stmt", sql, outcome: buildOutcome([]) }];
        await new PostgresAnalysisReader(db).checkStatements(statements);
        const both = [db.sql.unsafe(SHOWN_SETTINGS), db.sql.unsafe(SHOWN_SETTINGS)];
        return (await Promise.all(both)).flat();
      },
    });

    // ASSERT
    expect(settings).toEqual([DEFAULT_SETTINGS, DEFAULT_SETTINGS]);
  });

  it("should report a cited column Postgres reads from another table column", async () => {
    // ARRANGE
    const sql = "select m.first_name from member m";

    // ACT
    const report = await checkOutcome({
      sql,
      columns: (oids) => [buildCatalogNotNull(oids.member, 1)],
    });

    // ASSERT
    expect(report.source).toEqual([
      expect.stringMatching(/^stmt: column 1 \(v1\) cites \d+\.1, Postgres reads \d+\.2$/),
    ]);
  });

  it("should leave a column read through a view out, as Postgres cites the view", async () => {
    // ARRANGE
    const sql = "select first_name from named_member";

    // ACT
    const report = await checkOutcome({
      sql,
      columns: (oids) => [buildCatalogNotNull(oids.member, 2)],
    });

    // ASSERT
    expect(report.source).toEqual([]);
  });

  it("should report a non-null column an outer join can null, with no narrowing", async () => {
    // ARRANGE
    const sql = "select t.name from member m left join team t on t.id = m.id";

    // ACT
    const report = await checkOutcome({
      sql,
      columns: (oids) => [buildCatalogNotNull(oids.team, 2)],
    });

    // ASSERT
    expect(report.outerJoin).toEqual([
      "stmt: column 1 (v1) is non-null by catalog-not-null, Postgres lets range 3 null it",
    ]);
  });
});

const SHOWN_SETTINGS =
  "select current_setting('debug_print_parse') as parse, current_setting('client_min_messages') as level";

const DEFAULT_SETTINGS = { parse: "off", level: "notice" };

const LOWER_AT_27: BuiltinCall = { location: 27, id: 870 };

function buildCatalogNotNull(table: number, column: number): Nullability {
  return { kind: "nonnull", proof: { kind: "catalog-not-null", table, column } };
}

function buildRuleProof(builtin: BuiltinCall): Nullability {
  return { kind: "nonnull", proof: { kind: "rule", rule: "test-rule", builtins: [builtin] } };
}

interface TableOids {
  readonly member: number;
  readonly team: number;
}

interface CheckOutcomeOptions {
  readonly calls?: readonly ResolvedCall[];
  readonly sql: string;
  readonly columns: (oids: TableOids) => readonly Nullability[];
}

function checkOutcome({ sql, columns, calls }: CheckOutcomeOptions) {
  return runWithSetupDatabase({
    name: "postgres-analysis-test",
    setup: SETUP,
    use: async (db) => {
      const [oids] = await db.sql<TableOids[]>`
        select 'member'::regclass::oid::int as member, 'team'::regclass::oid::int as team
      `;

      const built = columns(oids).map((nullability, index) => {
        return { name: `v${index + 1}`, type: UNKNOWN, nullability, origin: null };
      });

      return new PostgresAnalysisReader(db).checkStatements([
        { id: "stmt", sql, outcome: buildOutcome(built, calls) },
      ]);
    },
  });
}

const UNKNOWN = { kind: "unknown", oid: null } as const;

function buildOutcome(columns: readonly Column[], calls?: readonly ResolvedCall[]): UnitOutcome {
  return {
    id: "stmt",
    kind: "ok",
    analysis: {
      kind: "select",
      columns,
      params: [],
      calls: calls ?? [],
      diagnostics: [],
      unreadViews: [],
    },
    rendered: { output: null, unknownColumns: [] },
  };
}

function checkSql(sql: string) {
  return runWithSetupDatabase({
    name: "postgres-analysis-test",
    setup: SETUP,
    use: async (db) => {
      const units = [{ id: "stmt", sql, params: [], sourcemaps: [] }];

      const { outcomes } = await new EngineAdapter().runUnits(units, {
        url: db.url,
        engine: { arrayElements: "assume-non-null", checkUnions: false, stringOverrides: {} },
        render: { fieldTransform: null, overrides: { types: {}, columns: {} } },
      });

      const [outcome] = outcomes;
      return new PostgresAnalysisReader(db).checkStatements([{ id: "stmt", sql, outcome }]);
    },
  });
}
