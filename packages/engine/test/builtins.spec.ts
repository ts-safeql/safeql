import { describe, expect, it } from "vitest";
import type { CatalogSnapshot, HostReply } from "../src/index";
import {
  OID,
  buildCatalogType,
  buildColumn,
  buildComputedColumn,
  buildDescribedReply,
  buildCatalog,
  buildCastRow,
  buildFunctionRow,
  buildOperatorRow,
  buildRelation,
} from "../src/core/testing/catalog-fixture";
import { resolveAnalysis, resolveNullabilities } from "../src/core/testing/engine";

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

    const buildCall = (token: string) => ({ location: sql.indexOf(token), id: null });

    // ACT
    const columns = resolveAnalysis({ sql, main }).columns;

    // ASSERT
    expect(columns).toMatchObject([
      {
        nullability: {
          proof: {
            kind: "narrowed",
            by: "where",
            builtins: [buildCall("="), buildCall("lower"), buildCall("::")],
          },
        },
      },
      { nullability: { proof: { kind: "narrowed", by: "where", builtins: [buildCall(">")] } } },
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

describe("citext extension operators", () => {
  const CITEXT = 50_010;
  const ACCOUNT = 60_010;
  const TEXT_EQUALITY_OID = 100;
  const OPERATOR_OID = 80_010;

  const account = buildRelation({
    oid: ACCOUNT,
    name: "account",
    columns: [
      buildColumn({ number: 1, name: "name", typeOid: CITEXT }),
      buildColumn({ number: 2, name: "alias", typeOid: CITEXT, notNull: "none" }),
      buildColumn({ number: 3, name: "code", typeOid: CITEXT, notNull: "none" }),
      buildColumn({ number: 4, name: "other", typeOid: CITEXT }),
      buildColumn({ number: 5, name: "label", typeOid: OID.text }),
    ],
  });

  const snapshotWithOperator = ({
    immutable = true,
    strict = true,
    extension = "citext",
    procedureName = "citext_eq",
    procedureSource = procedureName,
    procedureLanguage = "c",
    procedureExtension = "citext",
  }: {
    immutable?: boolean;
    strict?: boolean;
    extension?: string | null;
    procedureName?: string;
    procedureSource?: string;
    procedureLanguage?: string;
    procedureExtension?: string | null;
  } = {}) => {
    return buildCatalog({
      types: [
        buildCatalogType({ oid: CITEXT, name: "citext", overrides: { schema: "public" } }),
        buildCatalogType({
          oid: CITEXT + 1,
          name: "_citext",
          overrides: { schema: "public", element: CITEXT },
        }),
      ],
      relations: [account],
      operators: [
        buildOperatorRow({
          name: "=",
          schema: "pg_catalog",
          oid: TEXT_EQUALITY_OID,
          left: OID.text,
          right: OID.text,
          result: OID.bool,
          strict: true,
        }),
        buildOperatorRow({
          name: "=",
          schema: "public",
          oid: OPERATOR_OID,
          left: CITEXT,
          right: CITEXT,
          result: OID.bool,
          immutable,
          strict,
          extension,
          procedureName,
          procedureSource,
          procedureLanguage,
          procedureExtension,
        }),
        buildOperatorRow({
          name: "~~",
          schema: "public",
          oid: OPERATOR_OID + 1,
          left: CITEXT,
          right: CITEXT,
          result: OID.bool,
          immutable,
          strict,
          extension,
          procedureName: "texticlike",
          procedureSource: "texticlike",
          procedureLanguage: "internal",
          procedureExtension: "citext",
        }),
      ],
      casts: [
        buildCastRow({
          source: CITEXT,
          target: OID.text,
          context: "i",
          method: "b",
        }),
      ],
    });
  };

  it("should type strict citext comparisons as non-null and narrow their columns", () => {
    // ARRANGE
    const snapshot = snapshotWithOperator();
    const queries = [
      ["select name = 'x' as same from account", "same"],
      ["select name in ('x', 'y') as same from account", "same"],
      ["select name like 'x%' as same from account", "same"],
      ["select name from account where name = 'x'", "name"],
    ];

    // ACT
    const result = queries.map(([sql, name]) => {
      return resolveNullabilities({ sql, names: [name], snapshot });
    });

    // ASSERT
    expect(result).toEqual([["nonnull"], ["nonnull"], ["nonnull"], ["nonnull"]]);
  });

  it("should cite the operator PostgreSQL selects after resolving an IN list type", () => {
    // ARRANGE
    const sql = "select name in ('x', 'y'::text) as same from account";
    const main = buildDescribedReply(buildComputedColumn("same", OID.bool));

    // ACT
    const { columns } = resolveAnalysis({
      sql,
      main,
      settings: { snapshot: snapshotWithOperator() },
    });

    // ASSERT
    const nullability = columns?.[0]?.nullability;

    if (nullability?.kind !== "nonnull" || !("builtins" in nullability.proof)) {
      throw new Error("the IN expression should have a non-null proof");
    }

    const operatorIds = nullability.proof.builtins.flatMap(({ id }) => (id === null ? [] : [id]));
    expect(operatorIds).toEqual([TEXT_EQUALITY_OID]);
  });

  it("should keep a mixed-type IN nullable through a user-defined implicit cast", () => {
    // ARRANGE
    const base = snapshotWithOperator();
    const snapshot = {
      ...base,
      casts: [
        buildCastRow({
          source: CITEXT,
          target: OID.text,
          context: "i",
          method: "f",
          oid: OPERATOR_OID + 2,
          functionOid: OPERATOR_OID + 3,
        }),
      ],
    };
    const sql = "select name in ('x', 'y'::text) as same from account";
    const main = buildDescribedReply(buildComputedColumn("same", OID.bool));

    // ACT
    const { columns } = resolveAnalysis({ sql, main, settings: { snapshot } });

    // ASSERT
    expect(columns?.[0]?.nullability.kind).toBe("nullable");
  });

  it("should use the selected mixed-type operator for singleton, array, and variable IN items", () => {
    // ARRANGE
    const base = snapshotWithOperator();
    const snapshot = {
      ...base,
      operators: [
        ...base.operators,
        buildOperatorRow({
          name: "=",
          schema: "public",
          oid: OPERATOR_OID + 4,
          left: CITEXT,
          right: OID.text,
          result: OID.bool,
          strict: true,
          procedureName: "custom_eq",
          procedureSource: "custom_eq",
          procedureLanguage: "sql",
        }),
      ],
    };
    const queries = [
      "select name in ('x'::text) as same from account",
      "select name in ('x'::text, 'y'::text) as same from account",
      "select name in (other, label) as same from account",
    ];

    // ACT
    const result = queries.map((sql) => {
      return resolveNullabilities({ sql, names: ["same"], snapshot });
    });

    // ASSERT
    expect(result).toEqual([["nullable"], ["nullable"], ["nullable"]]);
  });

  it("should keep citext comparisons nullable when an operand can be null", () => {
    // ARRANGE
    const snapshot = snapshotWithOperator();
    const queries = [
      "select alias = 'x' as same from account",
      "select alias = name as same from account",
    ];

    // ACT
    const result = queries.map((sql) => {
      return resolveNullabilities({ sql, names: ["same"], snapshot });
    });

    // ASSERT
    expect(result).toEqual([["nullable"], ["nullable"]]);
  });

  it("should narrow citext keys in inner ON and USING joins", () => {
    // ARRANGE
    const snapshot = snapshotWithOperator();
    const queries = [
      "select a.code from account a join account b on a.code = b.code",
      "select code from account a join account b using (code)",
    ];

    // ACT
    const result = queries.map((sql) => {
      return resolveNullabilities({ sql, names: ["code"], snapshot });
    });

    // ASSERT
    expect(result).toEqual([["nonnull"], ["nonnull"]]);
  });

  it("should keep comparisons nullable for a user operator or an untrusted extension", () => {
    // ARRANGE
    const snapshots = [
      snapshotWithOperator({ extension: null }),
      snapshotWithOperator({ extension: "other" }),
      snapshotWithOperator({ immutable: false }),
      snapshotWithOperator({ strict: false }),
      snapshotWithOperator({ procedureName: "custom_eq", procedureSource: "custom_eq" }),
    ];

    // ACT
    const result = snapshots.map((snapshot) => {
      return resolveNullabilities({
        sql: "select name = 'x' as same from account",
        names: ["same"],
        snapshot,
      });
    });

    // ASSERT
    expect(result).toEqual([["nullable"], ["nullable"], ["nullable"], ["nullable"], ["nullable"]]);
  });
});

function resolveNullability(sql: string, snapshot: CatalogSnapshot) {
  const main = buildDescribedReply(buildComputedColumn("l", OID.int4));
  const { columns } = resolveAnalysis({ sql, main, settings: { snapshot } });
  return columns?.map((column) => column.nullability) ?? [];
}
