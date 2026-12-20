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
    buildColumn({ number: 1, name: "id", typeOid: OID.int4 }),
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
      "a BEFORE INSERT row trigger can fill it",
      { beforeInsertRowTrigger: true },
      "insert into member (id, first_name) values (1, $1)",
    ],
    [
      "a BEFORE UPDATE row trigger can fill it",
      { beforeUpdateRowTrigger: true },
      "update member set first_name = $1",
    ],
    [
      "an INSTEAD rule takes the row",
      { insteadOf: ["insert"] },
      "insert into member (id, first_name) values (1, $1)",
    ],
    [
      "the target is a view",
      { kind: "view" },
      "insert into member (id, first_name) values (1, $1)",
    ],
    [
      "OVERRIDING USER VALUE ignores it in an identity column",
      {
        columns: [
          buildColumn({ number: 1, name: "id", typeOid: OID.int4, overrides: { identity: "d" } }),
        ],
      },
      "insert into member (id) overriding user value values ($1)",
    ],
  ] as const)("should not report when %s", (_, overrides, sql) => {
    // ARRANGE
    const member = { ...MEMBER, ...overrides };

    // ACT
    const diagnostics = listDiagnostics({ sql, member });

    // ASSERT
    expect(diagnostics).toEqual([]);
  });

  it("should not look through a cast when the database has a user-defined cast", () => {
    // ARRANGE
    const sql = "update member set first_name = $1::text";

    const cast = buildCastRow({
      source: OID.bool,
      target: OID.text,
      context: "a",
      method: "f",
      oid: 90_000,
      functionOid: 90_001,
    });

    // ACT
    const diagnostics = listDiagnostics({ sql, casts: [cast] });

    // ASSERT
    expect(diagnostics).toEqual([]);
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
