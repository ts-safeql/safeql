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
