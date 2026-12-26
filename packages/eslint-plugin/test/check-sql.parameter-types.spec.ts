import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";
import { describe } from "vitest";

const { connections, withConnection } = setupCheckSqlRuleTester();

describe("check-sql", () => {
  ruleTester.run("parameter types", checkSqlRule, {
    valid: [
      {
        name: "an interpolated boolean literal selects a non-null column",
        options: withConnection(connections.withTag),
        code: "sql<{ has_private_url: boolean }>`SELECT ${true} AS has_private_url FROM member`",
      },
      {
        name: "an interpolated non-null variable selects a non-null column",
        options: withConnection(connections.withTag),
        code: `
        function select(flag: boolean) {
          sql<{ flag: boolean }>\`SELECT \${flag} AS flag\`
        }
      `,
      },
      {
        name: "a Date | null value binds to a nullable timestamptz column",
        options: withConnection(connections.withTag),
        code: `
        function insert(at: Date | null) {
          sql\`INSERT INTO test_nullable_timestamptz (colname) VALUES (\${at})\`
        }
      `,
      },
      {
        name: "a negative number fits after an operator and before a cast",
        options: withConnection(connections.withTag),
        code: `
        const delta = -1 as const;
        sql<{ id: number }>\`SELECT id FROM member WHERE id = (10-\${delta})\`
        sql<{ id: number }>\`SELECT id FROM member WHERE first_name = \${delta}::text\`
      `,
      },
      {
        name: "a union of literal-array types binds as one text array",
        options: withConnection(connections.withTag),
        code: `
        function insert(names: "load"[] | "verify"[] | "test"[]) {
          sql\`INSERT INTO test_insert_array_union_literals (colname) SELECT ARRAY(SELECT * FROM unnest(\${names}::text[]))\`
        }
      `,
      },
      {
        name: "a number that is selected as it is comes back as text",
        options: withConnection(connections.withTag),
        code: `
        function select(id: number, other: number, ids: number[], isFirst: boolean) {
          sql<{ id: string; one: string; ids: string }>\`SELECT \${id} AS id, \${1} AS one, \${ids} AS ids\`
          sql<{ id: string }>\`SELECT coalesce(\${id}, \${other}) AS id\`
          sql<{ id: string }>\`SELECT x.id FROM (SELECT \${id} AS id) x LEFT JOIN member ON false\`
          sql<{ id: string }>\`SELECT CASE WHEN \${isFirst} THEN \${id} ELSE \${other} END AS id\`
          sql<{ id: string }>\`SELECT * FROM (VALUES (\${id})) AS v (id)\`
        }
      `,
      },
      {
        name: "a number keeps its place in an array or a JSON value, as text",
        options: withConnection(connections.withTag),
        code: `
        function select(id: number, other: number) {
          sql<{ ids: string[][] }>\`SELECT ARRAY[[\${id}]] AS ids\`
          sql<{ value: { id: string } }>\`SELECT jsonb_build_object('id', coalesce(\${id}, \${other})) AS value\`
        }
      `,
      },
      {
        name: "a number that PostgreSQL reads as a number comes back as one",
        options: withConnection(connections.withTag),
        code: `
        function select(id: number, ids: number[]) {
          sql<{ id: number }>\`SELECT \${id}::int AS id\`
          sql<{ id: number }>\`SELECT \${id} + 1 AS id\`
          sql<{ id: number }>\`SELECT coalesce(id, \${id}) AS id FROM member\`
          sql<{ id: number }>\`SELECT id FROM member UNION SELECT \${id}\`
          sql<{ id: number }>\`SELECT unnest(\${ids}::int[]) AS id\`
        }
      `,
      },
      {
        name: "Prisma, whose own engine sends a type with each value",
        options: withConnection(connections.base, {
          targets: [
            { tag: "prisma.+($queryRaw|$executeRaw)", transform: "{type}[]" },
            { tag: "+(Prisma|P).sql", transform: "{type}[]" },
          ],
        }),
        code: `
        import { Prisma, Prisma as P } from "@prisma/client";
        function select(id: number, other: number, name: string) {
          P.sql<{ sum: number }[]>\`SELECT \${id} + \${other} AS sum\`
          prisma.$queryRaw<{ value: { id: number } }[]>\`SELECT jsonb_build_object('id', \${id}) AS value\`
          prisma.$queryRaw<{ sum: number }[]>\`SELECT \${id} + \${other} AS sum\`
          prisma.$executeRaw\`UPDATE member SET first_name = 'a' WHERE \${name} IS NULL\`
          Prisma.sql<{ id: number }[]>\`SELECT id FROM member WHERE \${name} IS NULL OR first_name = \${name}\`
        }
      `,
      },
    ],
    invalid: [
      {
        name: "a value whose type PostgreSQL cannot tell, so the query fails when it runs",
        options: withConnection(connections.withTag),
        code: `
        function select(id: number, ids: number[], name: string) {
          sql\`SELECT \${id}::int AS id, unnest(\${ids}) AS ids\`
          sql\`SELECT jsonb_build_object('id', \${id}) AS value\`
          sql\`UPDATE member SET first_name = 'a' WHERE \${name} IS NULL\`
        }
      `,
        errors: [
          { messageId: "invalidQuery", line: 3, column: 40, endColumn: 46 },
          { messageId: "invalidQuery", line: 4 },
          { messageId: "invalidQuery", line: 5 },
        ],
      },
      {
        name: "a number compared with a text column",
        options: withConnection(connections.withTag),
        code: `
        function select(id: number) {
          sql<{ id: string }>\`SELECT \${id} AS id FROM member WHERE first_name = \${id}\`
        }
      `,
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "a nullable interpolated variable selects a nullable column",
        options: withConnection(connections.withTag),
        code: `
        function select(flag: boolean | null) {
          sql<{ flag: boolean }>\`SELECT \${flag} AS flag\`
        }
      `,
        output: `
        function select(flag: boolean | null) {
          sql<{ flag: boolean | null }>\`SELECT \${flag} AS flag\`
        }
      `,
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
    ],
  });
});
