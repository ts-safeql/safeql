import dedent from "dedent";
import { describe } from "vitest";
import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";

const { connections, withConnection } = setupCheckSqlRuleTester();

type Query = { name: string; sql: string; types?: Record<string, string> };

describe("a string passed to a query", () => {
  ruleTester.run("check-sql", checkSqlRule, {
    valid: [
      toCase({
        name: "should be accepted for a uuid, next to values of other types",
        sql: "SELECT id FROM all_types WHERE uuid_column = ${text} AND numeric_column > ${count} AND int_column = ${text}::int",
      }),
      toCase({
        name: "should be accepted in a list of uuids",
        sql: "SELECT id FROM all_types WHERE uuid_column = ANY(${texts})",
      }),
      toCase({
        name: "should be accepted for a type whose override is a string",
        sql: "SELECT id FROM all_types WHERE jsonb_column = ${text}",
        types: { jsonb: "string" },
      }),
    ],
    invalid: [
      {
        ...toCase({
          name: "should be reported for an integer, at its place in the query",
          sql: "SELECT id FROM all_types WHERE uuid_column = ${text} AND int_column = ${text}",
        }),
        errors: [{ ...toMismatch("integer = text"), line: 2, column: 91 }],
      },
      {
        ...toCase({
          name: "should be reported for a uuid whose override names another type",
          sql: "SELECT id FROM all_types WHERE uuid_column = ${text}",
          types: { uuid: "Uuid" },
        }),
        errors: [toMismatch("uuid = text")],
      },
      {
        ...toCase({
          name: "should be reported in a list of uuids whose override names another type",
          sql: "SELECT id FROM all_types WHERE uuid_column = ANY(${texts})",
          types: { _uuid: "UuidList" },
        }),
        errors: [toMismatch("uuid = text")],
      },
      ...["= ${text}", "= ANY(${texts})"].map((condition) => ({
        ...toCase({
          name: `should be reported for a domain whose override names another type: ${condition}`,
          sql: `SELECT id FROM all_types WHERE uuid_column::member_uuid ${condition}`,
          types: { member_uuid: "MemberId" },
        }),
        errors: [toMismatch("member_uuid = text")],
      })),
      {
        name: "should be reported for a uuid with Prisma, which sends it as text",
        options: withConnection(connections.base, {
          targets: [{ tag: "prisma.$queryRaw", transform: "{type}[]" }],
        }),
        code: "function run(text: string) { prisma.$queryRaw<{ id: number }[]>`SELECT id FROM all_types WHERE uuid_column = ${text}`; }",
        errors: [toMismatch("uuid = text")],
      },
    ],
  });
});

function toCase({ name, sql, types = {} }: Query) {
  return {
    name,
    options: withConnection(connections.withTag, { overrides: { types } }),
    code: dedent`
      function run(text: string, texts: string[], count: number) {
        sql<{ id: number }>\`${sql}\`;
      }
    `,
  };
}

function toMismatch(types: string) {
  const hint =
    "Hint: No operator matches the given name and argument types. You might need to add explicit type casts.";

  return {
    messageId: "invalidQuery" as const,
    data: { error: `operator does not exist: ${types}\n${hint}` },
  };
}
