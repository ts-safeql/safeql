import dedent from "dedent";
import { describe } from "vitest";
import type { TypeOverride } from "../src/rules/RuleOptions";
import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";

const { connections, withConnection } = setupCheckSqlRuleTester();

const CAST_HINT =
  "Hint: No operator matches the given name and argument types. You might need to add explicit type casts.";

type Query = { sql: string; types?: Record<string, TypeOverride> };

describe("a string passed to a query", () => {
  ruleTester.run("check-sql", checkSqlRule, {
    valid: [
      { name: "a uuid", sql: "SELECT id FROM all_types WHERE uuid_column = ${text}" },
      { name: "a bigint", sql: "SELECT id FROM all_types WHERE bigint_column > ${text}" },
      { name: "a numeric", sql: "UPDATE all_types SET numeric_column = ${text} RETURNING id" },
      {
        name: "a list of uuids",
        sql: "SELECT id FROM all_types WHERE uuid_column = ANY(${texts})",
      },
      {
        name: "a uuid next to a number and a string that is cast",
        sql: "SELECT id FROM all_types WHERE uuid_column = ${text} AND numeric_column > ${count} AND int_column = ${text}::int",
      },
      {
        name: "a uuid whose override also takes a string",
        sql: "SELECT id FROM all_types WHERE uuid_column = ${text}",
        types: { uuid: { parameter: "+(Uuid|string)", return: "Uuid" } },
      },
      {
        name: "a uuid when it has the type of the override",
        sql: "SELECT id FROM all_types WHERE uuid_column = ${uuid}",
        types: { uuid: "Uuid" },
      },
    ].map(({ name, ...query }) => ({ ...toCase(query), name: `should be accepted for ${name}` })),
    invalid: [
      {
        name: "an integer",
        sql: "SELECT id FROM all_types WHERE int_column = ${text}",
        error: `operator does not exist: integer = text\n${CAST_HINT}`,
      },
      {
        name: "a date",
        sql: "SELECT id FROM all_types WHERE date_column = ${text}",
        error: `operator does not exist: date = text\n${CAST_HINT}`,
      },
      {
        name: "an enum",
        sql: "SELECT id FROM member WHERE role = ${text}",
        error: `operator does not exist: role = text\n${CAST_HINT}`,
      },
      {
        name: "a list of uuids",
        sql: "SELECT id FROM all_types WHERE uuid_column = ANY(${text})",
        error: "op ANY/ALL (array) requires array on right side",
      },
      {
        name: "a uuid whose override names another type",
        sql: "SELECT id FROM all_types WHERE uuid_column = ${text}",
        types: { uuid: "Uuid" },
        error: `operator does not exist: uuid = text\n${CAST_HINT}`,
      },
      {
        name: "a uuid whose override takes only a list of strings",
        sql: "SELECT id FROM all_types WHERE uuid_column = ${text}",
        types: { uuid: "string[]" },
        error: `operator does not exist: uuid = text\n${CAST_HINT}`,
      },
      {
        name: "an integer next to a uuid",
        sql: "SELECT id FROM all_types WHERE uuid_column = ${text} AND int_column = ${text}",
        error: `operator does not exist: integer = text\n${CAST_HINT}`,
      },
    ].map(({ name, error, ...query }) => ({
      ...toCase(query),
      name: `should be reported for ${name}`,
      errors: [{ messageId: "invalidQuery" as const, data: { error } }],
    })),
  });

  ruleTester.run("check-sql", checkSqlRule, {
    valid: [
      {
        ...toCase({
          sql: "SELECT id FROM all_types WHERE uuid_column = ANY(${texts})",
          types: { uuid: "Uuid", _uuid: "string[]" },
        }),
        name: "should be accepted for a list of uuids whose own override takes it",
      },
      {
        ...toCase({
          sql: "SELECT id FROM all_types WHERE numeric_column = ANY(${texts})",
          types: { _numeric: { parameter: "string", return: "number[]" } },
        }),
        name: "should be accepted for a list of numerics whose own override takes its text form",
      },
    ],
    invalid: [
      {
        ...toCase({
          sql: "SELECT id FROM all_types WHERE uuid_column = ANY(${texts})",
          types: { _uuid: "UuidList" },
        }),
        name: "should be reported for a list of uuids whose override names another type",
        errors: [
          {
            messageId: "invalidQuery",
            data: { error: `operator does not exist: uuid = text\n${CAST_HINT}` },
          },
        ],
      },
      {
        ...toCase({
          sql: "SELECT id FROM all_types WHERE uuid_column = ${text} AND text_column = ${count}",
        }),
        name: "should leave the error of another value where it is",
        errors: [
          {
            messageId: "invalidQuery",
            data: { error: `operator does not exist: text = integer\n${CAST_HINT}` },
            line: 4,
            column: 92,
          },
        ],
      },
      {
        name: "should be reported for a uuid with Prisma, which sends it as text",
        options: withConnection(connections.base, {
          targets: [{ tag: "prisma.$queryRaw", transform: "{type}[]" }],
        }),
        code: "function run(text: string) { prisma.$queryRaw<{ id: number }[]>`SELECT id FROM all_types WHERE uuid_column = ${text}`; }",
        errors: [
          {
            messageId: "invalidQuery",
            data: { error: `operator does not exist: uuid = text\n${CAST_HINT}` },
          },
        ],
      },
      {
        name: "should be reported for a uuid with a bound Prisma method",
        options: withConnection(connections.base, {
          targets: [{ tag: "$typedQueryRaw", transform: "{type}[]" }],
        }),
        code: dedent`
          declare const prisma: {
            $queryRaw<T>(text: TemplateStringsArray, ...values: unknown[]): Promise<T>;
          };

          const $typedQueryRaw = prisma.$queryRaw.bind(prisma) as typeof prisma.$queryRaw;

          function run(text: string) {
            $typedQueryRaw<{ id: number }[]>\`SELECT id FROM all_types WHERE uuid_column = \${text}\`;
          }
        `,
        errors: [
          {
            messageId: "invalidQuery",
            data: { error: `operator does not exist: uuid = text\n${CAST_HINT}` },
          },
        ],
      },
    ],
  });
});

function toCase({ sql, types = {} }: Query) {
  return {
    options: withConnection(connections.withTag, { overrides: { types } }),
    code: dedent`
      type Uuid = string & { readonly __brand: "Uuid" };

      function run(text: string, texts: string[], uuid: Uuid, count: number) {
        sql<{ id: number }>\`${sql}\`;
      }
    `,
  };
}
