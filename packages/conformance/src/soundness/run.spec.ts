import { describe, expect, it } from "vitest";
import {
  toLiteralStatement,
  type StatementPlan,
  type StatementSoundness,
  checkStatements,
} from "./run.ts";
import type { Nullability, SqlType, TsType } from "@ts-safeql/engine";
import { openPool } from "../db.ts";
import { SERVER_URL, runWithSetupDatabase } from "../test-database.ts";
import type { InferredColumn } from "./inferred.ts";

describe("toLiteralStatement", () => {
  it("should replace each placeholder by its parameter's literal, repeats included", async () => {
    // ARRANGE
    const statement = "select $1, $2, $1";
    const literals = ["(1)::int4", "('a')::text"];

    // ACT
    const bound = await toLiteralStatement(statement, literals);

    // ASSERT
    expect(bound).toBe("select (1)::int4, ('a')::text, (1)::int4");
  });

  it("should leave $1 in strings, quoted names, comments, dollar quotes and names", async () => {
    // ARRANGE
    const statement = `select '$1', "x$1", E'\\'$1', $f$ $1 $f$, a$1 /* $1 */ -- $1\n, $1`;
    const literals = ["(1)::int4"];

    // ACT
    const bound = await toLiteralStatement(statement, literals);

    // ASSERT
    expect(bound).toBe(`select '$1', "x$1", E'\\'$1', $f$ $1 $f$, a$1 /* $1 */ -- $1\n, (1)::int4`);
  });

  it("should read $01 as parameter 1", async () => {
    // ARRANGE
    const statement = "select $01";
    const literals = ["(1)::int4"];

    // ACT
    const bound = await toLiteralStatement(statement, literals);

    // ASSERT
    expect(bound).toBe("select (1)::int4");
  });

  it("should keep the text around a placeholder after characters wider than a byte", async () => {
    // ARRANGE
    const statement = "select 'é😀', $1";
    const literals = ["(1)::int4"];

    // ACT
    const bound = await toLiteralStatement(statement, literals);

    // ASSERT
    expect(bound).toBe("select 'é😀', (1)::int4");
  });
});

const PROVEN: Nullability = {
  kind: "nonnull",
  proof: { kind: "rule", rule: "test-never-null", builtins: [] },
};

const NUMBER: TsType = { kind: "type", value: "number", type: "int4" };
const TEXT: SqlType = { kind: "scalar", oid: 25, name: "text", domain: null };

const describeOnServer = describe.skipIf(SERVER_URL === undefined);

describeOnServer("checkStatements against a server", { concurrent: true }, () => {
  it("should refute a left-joined column typed non-null with a seeded row with no team", async () => {
    // ARRANGE
    const statement = buildPlan(
      "select t.name from member m left join team t on t.id = m.team_id",
      [buildProvenColumn({ name: "name" })],
    );

    // ACT
    const report = await check(statement);
    const checks = report.findings.map((finding) => finding.check);

    // ASSERT
    expect(checks).toEqual(["nullability"]);
  });

  it("should refute an aggregate typed non-null over no rows in the empty run", async () => {
    // ARRANGE
    const statement = buildPlan("select max(id) as top from member", [
      buildProvenColumn({ name: "top" }),
    ]);

    // ACT
    const report = await check(statement);
    const [first] = report.findings;
    const example = first?.example;

    // ASSERT
    expect(example).toContain("in the empty state");
  });

  it("should refute a non-null element type with seeded NULL array elements", async () => {
    // ARRANGE
    const tags: SqlType = {
      kind: "array",
      oid: 1009,
      element: TEXT,
      elements: PROVEN,
      domain: null,
    };

    const statement = buildPlan("select tags from member where tags is not null", [
      buildProvenColumn({ name: "tags", type: tags }),
    ]);

    // ACT
    const report = await check(statement);
    const checks = report.findings.map((finding) => finding.check);

    // ASSERT
    expect(checks).toEqual(["array-element"]);
  });

  it("should refute a money value typed number at the TypeScript level", async () => {
    // ARRANGE
    const statement = buildPlan("select 1::money as m", [
      buildProvenColumn({ name: "m", type: TEXT, rendered: NUMBER }),
    ]);

    // ACT
    const report = await check(statement);
    const checks = report.findings.map((finding) => finding.check);

    // ASSERT
    expect(checks).toEqual(["decoded"]);
  });

  it("should bind parameters from their type's samples and NULL", async () => {
    // ARRANGE
    const statement = buildPlan("select $1::int as v", [buildProvenColumn({ name: "v" })]);

    // ACT
    const report = await check(statement);
    const [first] = report.findings;
    const example = first?.example;

    // ASSERT
    expect(report.ran).toBeGreaterThan(1);
    expect(example).toContain("(NULL)::integer");
  });

  it("should refute a fallback typed non-null for a NULL parameter and no rows", async () => {
    // ARRANGE
    const statement = buildPlan("select coalesce($1::int, (select max(id) from member)) as v", [
      buildProvenColumn({ name: "v" }),
    ]);

    // ACT
    const report = await check(statement);
    const [first] = report.findings;
    const example = first?.example;

    // ASSERT
    expect(example).toContain("in the empty state with ((NULL)::integer)");
  });

  it("should run a parameter whose type accepts no sample but NULL", async () => {
    // ARRANGE
    const statement = buildPlan("select $1::huge_int as v", [buildProvenColumn({ name: "v" })]);

    // ACT
    const report = await check(statement);
    const checks = report.findings.map((finding) => finding.check);

    // ASSERT
    expect(checks).toEqual(["nullability"]);
  });

  it("should decode a NULL array element as null", async () => {
    // ARRANGE
    const nothing: TsType = { kind: "type", value: "null", type: "null" };
    const ids: TsType = { kind: "array", value: { kind: "union", value: [NUMBER, nothing] } };

    const statement = buildPlan("select array[1, null] as ids", [
      buildProvenColumn({ name: "ids", type: TEXT, rendered: ids }),
    ]);

    // ACT
    const report = await check(statement);

    // ASSERT
    expect(report.ran).toBeGreaterThan(0);
    expect(report.findings).toEqual([]);
  });

  it("should fail when a value cannot be decoded", async () => {
    // ARRANGE
    const statement = buildPlan("select 1::int as a", [buildProvenColumn({ name: "a" })]);

    const parsers = {
      23: () => {
        throw new Error("unreadable");
      },
    };

    // ACT
    const report = check(statement, parsers);

    // ASSERT
    await expect(report).rejects.toThrow("unreadable");
  });

  it("should count no run and no finding for a statement that never runs", async () => {
    // ARRANGE
    const statement = buildPlan("select * from nowhere", []);

    // ACT
    const report = await check(statement);

    // ASSERT
    expect(report).toEqual({
      id: "stmt",
      ran: 0,
      findings: [],
      neverNull: [],
      uncaughtMutations: [],
    });
  });

  async function check(
    statement: StatementPlan,
    parsers?: Readonly<Record<number, () => never>>,
  ): Promise<StatementSoundness> {
    return runWithSetupDatabase({
      name: "soundness-test",
      setup: `
  create domain huge_int as int check (value > 99999999);
  create table team (id int primary key, name text not null);
  create table member (id int primary key, team_id int references team (id), tags text[]);
`,
      use: async (db) => {
        const decoder = openPool(db.url, 1);

        try {
          await decoder`select 1`;

          const [report] = await checkStatements({
            db,
            plans: [statement],
            parsers: { ...decoder.options.parsers, ...parsers },
          });

          return report;
        } finally {
          await decoder.end();
        }
      },
    });
  }
});

type BuildProvenColumnOptions = { name: string; type?: SqlType; rendered?: TsType | null };

function buildProvenColumn({
  name,
  type = TEXT,
  rendered = null,
}: BuildProvenColumnOptions): InferredColumn {
  return { name, nullability: PROVEN, type, rendered };
}

function buildPlan(sql: string, columns: InferredColumn[]): StatementPlan {
  return { id: "stmt", sql, columns, expectedNeverNull: [] };
}
