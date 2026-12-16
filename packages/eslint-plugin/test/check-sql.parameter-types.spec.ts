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
        name: "a union of literal-array types binds as one text array",
        options: withConnection(connections.withTag),
        code: `
        function insert(names: "load"[] | "verify"[] | "test"[]) {
          sql\`INSERT INTO test_insert_array_union_literals (colname) SELECT ARRAY(SELECT * FROM unnest(\${names}::text[]))\`
        }
      `,
      },
    ],
    invalid: [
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
