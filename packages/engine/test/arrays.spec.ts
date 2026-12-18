import { describe, expect, it } from "vitest";
import type {
  ArrayElementPolicy,
  CatalogSnapshot,
  Column,
  Nullability,
  SqlType,
} from "../src/index";
import {
  OID,
  OPTIONS,
  SNAPSHOT,
  buildComputedColumn,
  buildDescribedReply,
  buildCatalog,
} from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

describe("arrays", () => {
  it("should give ARRAY[...] each element's nullability, also when nested or cast", () => {
    // ARRANGE
    const cases: ResolveElementsOptions[] = [
      { sql: "select array[m.first_name] from member m" },
      { sql: "select array[m.nickname] from member m" },
      { sql: "select array[array['a'], array['b']] from member m" },
      { sql: "select array[]::text[] from member m", policy: "strict" },
    ];

    // ACT
    const result = cases.map((options) => resolveElements(options));

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable", "nonnull", "nonnull"]);
  });

  it("should parse an array literal for NULL elements, including nested and quoted", () => {
    // ARRANGE
    const cases: ResolveElementsOptions[] = [
      { sql: "select '{a,b}'::text[]", policy: "strict" },
      { sql: "select '{{a},{NULL}}'::text[]" },
      { sql: `select '{"NULL", "x,y"}'::text[]`, policy: "strict" },
      { sql: "select '{a, null }'::text[]" },
    ];

    // ACT
    const result = cases.map((options) => resolveElements(options));

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable", "nonnull", "nullable"]);
  });

  it("should give unnest its array's element nullability in targets and in FROM", () => {
    // ARRANGE
    const cases: ResolveUnnestedOptions[] = [
      { sql: "select unnest(m.moods) from member m" },
      { sql: "select unnest(m.moods) from member m", policy: "strict" },
      { sql: "select unnest(array[array['a'], array['b']])" },
      { sql: "select unnest(array['{NULL}'::text[]])" },
      { sql: "select unnest(array[m.moods]) from member m" },
      { sql: "select u from member m, unnest(array[m.nickname]) as u" },
    ];

    // ACT
    const result = cases.map((options) => resolveUnnested(options));

    // ASSERT
    expect(result).toEqual(["assumed", "nullable", "nonnull", "nullable", "assumed", "nullable"]);
  });

  it("should type a jsonb null cast into a number array as a NULL element on PG 18", () => {
    // ARRANGE
    const postgres18 = buildCatalog({ serverVersion: 180000 });

    const cases: ResolveElementsOptions[] = [
      { sql: "select array['null'::jsonb]::int4[]", policy: "strict", snapshot: SNAPSHOT },
      { sql: "select array['null'::jsonb]::int4[]", policy: "strict", snapshot: postgres18 },
      { sql: "select array[m.id]::int8[] from member m", policy: "strict", snapshot: postgres18 },
    ];

    // ACT
    const result = cases.map((options) => resolveElements(options));

    // ASSERT
    expect(result).toEqual(["nonnull", "nullable", "nonnull"]);
  });

  it("should nest built arrays one array per dimension", () => {
    // ARRANGE
    const cases: ResolveNestingOptions[] = [
      { sql: "select array[[m.first_name], [m.first_name]] from member m" },
      { sql: "select array[array[m.first_name], array['b']] from member m" },
      { sql: "select array_agg(m.moods) from member m", typeOid: OID.moodArray },
      { sql: "select array(select m.moods from member m)", typeOid: OID.moodArray },
      { sql: "select '{{a,b},{c,d}}'::text[]" },
      {
        sql: "with w as (select array_agg(m.first_name) as names from member m group by m.id) select array_agg(w.names) from w",
      },
    ];

    // ACT
    const result = cases.map((options) => resolveNesting(options));

    // ASSERT
    expect(result).toEqual([
      "text[][]",
      "text[][]",
      "mood[][]",
      "mood[][]",
      "text[][]",
      "text[][]",
    ]);
  });

  it("should keep stored arrays and arrays or aggregates of scalars one-dimensional", () => {
    // ARRANGE
    const cases: ResolveNestingOptions[] = [
      { sql: "select m.moods from member m", typeOid: OID.moodArray },
      { sql: "select array[m.first_name] from member m" },
      { sql: "select array_agg(m.first_name) from member m" },
      { sql: "select '{}'::text[]" },
      { sql: "select array[m.mood, 'happy'::public.mood] from member m", typeOid: OID.moodArray },
      { sql: "select array[(select min(m.first_name) from member m)]" },
    ];

    // ACT
    const result = cases.map((options) => resolveNesting(options));

    // ASSERT
    expect(result).toEqual(["mood[]", "text[]", "text[]", "text[]", "mood[]", "text[]"]);
  });

  it("should nest unknown elements for an aggregate over values of unknown type", () => {
    // ARRANGE
    const cases: ResolveNestingOptions[] = [
      { sql: "select array_agg(public.anything(m.id)) from member m" },
      { sql: "select array[public.anything(m.id)] from member m" },
    ];

    // ACT
    const result = cases.map((options) => resolveNesting(options));

    // ASSERT
    expect(result).toEqual(["unknown[]", "unknown[]"]);
  });
});

interface ResolveColumnOptions {
  readonly sql: string;
  readonly typeOid: number;
  readonly policy: ArrayElementPolicy;
  readonly snapshot?: CatalogSnapshot;
}

function resolveColumn({
  sql,
  typeOid,
  policy,
  snapshot = SNAPSHOT,
}: ResolveColumnOptions): Column {
  const options = { ...OPTIONS, arrayElements: policy };

  const [column] =
    resolveAnalysis({
      sql,
      main: buildDescribedReply(buildComputedColumn("v", typeOid)),
      settings: { snapshot, options },
    }).columns ?? [];

  return column;
}

interface ResolveElementsOptions {
  readonly sql: string;
  readonly policy?: ArrayElementPolicy;
  readonly snapshot?: CatalogSnapshot;
}

function resolveElements({
  sql,
  policy = "assume-non-null",
  snapshot = SNAPSHOT,
}: ResolveElementsOptions): Nullability["kind"] {
  return getLeafElements(resolveColumn({ sql, typeOid: OID.textArray, policy, snapshot }).type);
}

function getLeafElements(type: SqlType): Nullability["kind"] {
  if (type.kind !== "array") {
    throw new Error(`expected an array, got ${type.kind}`);
  }

  return type.element.kind === "array" ? getLeafElements(type.element) : type.elements.kind;
}

interface ResolveUnnestedOptions {
  readonly sql: string;
  readonly policy?: ArrayElementPolicy;
}

function resolveUnnested({
  sql,
  policy = "assume-non-null",
}: ResolveUnnestedOptions): Nullability["kind"] {
  return resolveColumn({ sql, typeOid: OID.text, policy }).nullability.kind;
}

function formatShape(type: SqlType): string {
  switch (type.kind) {
    case "array":
      return `${formatShape(type.element)}[]`;
    case "scalar":
    case "enum":
      return type.name;
    default:
      return type.kind;
  }
}

interface ResolveNestingOptions {
  readonly sql: string;
  readonly typeOid?: number;
}

function resolveNesting({ sql, typeOid = OID.textArray }: ResolveNestingOptions): string {
  return formatShape(resolveColumn({ sql, typeOid, policy: "assume-non-null" }).type);
}
