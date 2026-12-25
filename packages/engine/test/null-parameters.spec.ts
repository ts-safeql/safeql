import { describe, expect, it } from "vitest";
import type { CatalogRelation } from "../src/index";
import {
  OID,
  buildCastRow,
  buildCatalog,
  buildColumn,
  buildRelation,
} from "../src/core/testing/catalog-fixture";
import { resolveAnalysis } from "../src/core/testing/engine";

const MEMBER = buildRelation({
  oid: OID.member,
  name: "member",
  columns: [
    buildColumn({ number: 1, name: "id", typeOid: OID.int4, overrides: { identity: "d" } }),
    buildColumn({ number: 2, name: "first_name", typeOid: OID.text }),
    buildColumn({ number: 3, name: "nickname", typeOid: OID.text, notNull: "none" }),
  ],
});

describe("a parameter that can be null written into a NOT NULL column", () => {
  it("should report PostgreSQL's error at the parameter", () => {
    // ARRANGE
    const sql = "insert into member (id, first_name) values (1, $1)";

    // ACT
    const diagnostics = listDiagnostics({ sql });

    // ASSERT
    expect(diagnostics).toEqual([
      {
        code: "postgres-error",
        message: `null value in column "first_name" of relation "member" violates not-null constraint`,
        position: sql.indexOf("$1") + 1,
        hint: "PostgreSQL prepares this statement but refuses it when this value is null (23502).",
      },
    ]);
  });

  it("should name the domain when the column's type refuses NULL", () => {
    // ARRANGE
    const sql = "update member set email = $1";
    const email = buildColumn({ number: 4, name: "email", typeOid: OID.email, notNull: "none" });
    const member = { ...MEMBER, columns: [...MEMBER.columns, email] };

    // ACT
    const messages = listDiagnostics({ sql, member }).map((diagnostic) => diagnostic.message);

    // ASSERT
    expect(messages).toEqual(["domain email does not allow null values"]);
  });

  it.each([
    [
      "a BEFORE INSERT row trigger",
      { beforeInsertRowTrigger: true },
      "insert into member (id, first_name) values (1, $1)",
      "insert into member (id, first_name) values (1, $1)",
    ],
    [
      "a BEFORE UPDATE row trigger",
      { beforeUpdateRowTrigger: true },
      "update member set first_name = $1",
      "update member set first_name = $1",
    ],
    [
      "an INSTEAD rule",
      { insteadOf: ["insert"] },
      "insert into member (id, first_name) values (1, $1)",
      "insert into member (id, first_name) values (1, $1)",
    ],
    [
      "a view as the target",
      { kind: "view" },
      "insert into member (id, first_name) values (1, $1)",
      "insert into member (id, first_name) values (1, $1)",
    ],
    [
      "OVERRIDING USER VALUE on an identity column",
      {},
      "insert into member (id, first_name) overriding user value values ($1, 'a')",
      "insert into member (id, first_name) values ($1, 'a')",
    ],
  ] as const)("should report only without %s", (_, overrides, rescued, written) => {
    // ARRANGE
    const member = { ...MEMBER, ...overrides };

    // ACT
    const rescuedDiagnostics = listDiagnostics({ sql: rescued, member });
    const writtenDiagnostics = listDiagnostics({ sql: written });

    // ASSERT
    expect([rescuedDiagnostics.length, writtenDiagnostics.length]).toEqual([0, 1]);
  });

  it("should not report an UPDATE whose WHERE tests the same parameter", () => {
    // ARRANGE
    const sql = "update member set first_name = $1 where $1 is not null";

    // ACT
    const diagnostics = listDiagnostics({ sql });

    // ASSERT
    expect(diagnostics).toEqual([]);
  });

  it.each([
    ["changes only the rows that differ", "where first_name is distinct from $1"],
    ["matches when the value is null", "where $1 is null"],
    ["matches rows another way", "where id = 1 or $1 = 'a'"],
  ])("should report an UPDATE whose WHERE %s", (_, where) => {
    // ARRANGE
    const sql = `update member set first_name = $1 ${where}`;

    // ACT
    const diagnostics = listDiagnostics({ sql });

    // ASSERT
    expect(diagnostics).toHaveLength(1);
  });

  it.each([
    ["also tests the value", "where first_name is distinct from $1 and $1 is not null"],
    ["compares the value with NULL", "where $1 is distinct from null"],
    ["has no other way to match", "where $1 is not null or false"],
  ])("should not report an UPDATE whose WHERE %s", (_, where) => {
    // ARRANGE
    const sql = `update member set first_name = $1 ${where}`;

    // ACT
    const diagnostics = listDiagnostics({ sql });

    // ASSERT
    expect(diagnostics).toEqual([]);
  });

  it("should report an INSERT ... SELECT that writes the value into two columns", () => {
    // ARRANGE
    const sql = "insert into member (first_name, nickname) select $1, $1";

    // ACT
    const diagnostics = listDiagnostics({ sql });

    // ASSERT
    expect(diagnostics).toHaveLength(1);
  });

  it("should not report a column refused only by a CHECK constraint", () => {
    // ARRANGE
    const sql = "update member set first_name = $1";
    const firstName = buildColumn({ number: 2, name: "first_name", typeOid: OID.text });
    const checked = { ...firstName, notNull: "checked" } as const;
    const [id] = MEMBER.columns;
    const member = { ...MEMBER, columns: [id, checked] };

    // ACT
    const diagnostics = listDiagnostics({ sql, member });

    // ASSERT
    expect(diagnostics).toEqual([]);
  });

  it("should report a cast parameter when user-defined casts target other types", () => {
    // ARRANGE
    const sql = "update member set first_name = $1::text";
    const cast = buildUserCast({ target: OID.int8, strict: false });

    // ACT
    const diagnostics = listDiagnostics({ sql, casts: [cast] });

    // ASSERT
    expect(diagnostics).toHaveLength(1);
  });

  it("should not report when a non-strict user-defined cast targets the column's type", () => {
    // ARRANGE
    const sql = "update member set first_name = $1::int4";
    const loose = buildUserCast({ target: OID.text, strict: false });
    const strict = buildUserCast({ target: OID.text, strict: true });

    // ACT
    const looseDiagnostics = listDiagnostics({ sql, casts: [loose] });
    const strictDiagnostics = listDiagnostics({ sql, casts: [strict] });

    // ASSERT
    expect([looseDiagnostics.length, strictDiagnostics.length]).toEqual([0, 1]);
  });

  it("should report a parameter behind a chain of casts", () => {
    // ARRANGE
    const sql = "update member set first_name = $1::text::varchar";

    // ACT
    const diagnostics = listDiagnostics({ sql });

    // ASSERT
    expect(diagnostics).toHaveLength(1);
  });

  it("should report when the value does not go through the non-strict user-defined cast", () => {
    // ARRANGE
    const sql = "update member set first_name = $1::varchar";
    const cast = buildUserCast({ target: OID.varchar, strict: false });

    // ACT
    const diagnostics = listDiagnostics({ sql, casts: [cast] });

    // ASSERT
    expect(diagnostics).toHaveLength(1);
  });

  it("should not report when a non-strict user-defined cast runs inside a chain of casts", () => {
    // ARRANGE
    const sql = "update member set first_name = $1::int4::varchar";
    const loose = buildUserCast({ target: OID.varchar, strict: false });
    const strict = buildUserCast({ target: OID.varchar, strict: true });

    // ACT
    const looseDiagnostics = listDiagnostics({ sql, casts: [loose] });
    const strictDiagnostics = listDiagnostics({ sql, casts: [strict] });

    // ASSERT
    expect([looseDiagnostics.length, strictDiagnostics.length]).toEqual([0, 1]);
  });
});

interface ListDiagnosticsOptions {
  readonly sql: string;
  readonly member?: CatalogRelation;
  readonly casts?: Parameters<typeof buildCatalog>[0]["casts"];
}

function listDiagnostics({ sql, member = MEMBER, casts = [] }: ListDiagnosticsOptions) {
  const snapshot = buildCatalog({ relations: [member], casts });
  const main = { kind: "described", params: [OID.text], columns: null } as const;
  const params = [{ index: 1, nullable: "yes" }] as const;
  return resolveAnalysis({ sql, main, settings: { snapshot, params } }).diagnostics;
}

interface BuildUserCastOptions {
  readonly target: number;
  readonly strict: boolean;
}

function buildUserCast({ target, strict }: BuildUserCastOptions) {
  return buildCastRow({
    source: OID.int4,
    target,
    context: "a",
    method: "f",
    oid: 90_000,
    functionOid: 90_001,
    strict,
  });
}
