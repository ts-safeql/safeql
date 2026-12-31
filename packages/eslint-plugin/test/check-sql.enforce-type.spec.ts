import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";
import { describe } from "vitest";

const { connections, withConnection } = setupCheckSqlRuleTester();

describe("check-sql", () => {
  ruleTester.run("enforceType option", checkSqlRule, {
    valid: [
      {
        name: "valid query with enforceType: 'suggest' should pass",
        options: withConnection(connections.withTag, { enforceType: "suggest" }),
        code: "sql<{ id: number }>`select id from member`",
      },
      {
        name: "valid query with enforceType: 'fix' (explicit) should pass",
        options: withConnection(connections.withTag, { enforceType: "fix" }),
        code: "sql<{ id: number }>`select id from member`",
      },
    ],
    invalid: [
      {
        name: "missing type annotation with enforceType: 'suggest' should provide suggestion instead of fix",
        options: withConnection(connections.withTag, { enforceType: "suggest" }),
        code: "sql`select id from member`",
        errors: [
          {
            messageId: "missingTypeAnnotations",
            suggestions: [
              {
                messageId: "addTypeAnnotation",
                output: "sql<{ id: number }>`select id from member`",
              },
            ],
          },
        ],
      },
      {
        name: "incorrect type annotation with enforceType: 'suggest' should provide suggestion instead of fix",
        options: withConnection(connections.withTag, { enforceType: "suggest" }),
        code: "sql<{ id: string }>`select id from member`",
        errors: [
          {
            messageId: "incorrectTypeAnnotations",
            suggestions: [
              {
                messageId: "replaceTypeAnnotation",
                output: "sql<{ id: number }>`select id from member`",
              },
            ],
          },
        ],
      },
      {
        name: "missing type annotation with many columns should list one column per line",
        options: withConnection(connections.withTag),
        code: "sql`select 1 as first_number, 2 as second_number, 3 as third_number`",
        output:
          "sql<{ first_number: number; second_number: number; third_number: number }>`select 1 as first_number, 2 as second_number, 3 as third_number`",
        errors: [
          {
            messageId: "missingTypeAnnotations",
            data: {
              fix: [
                "{",
                "    first_number: number;",
                "    second_number: number;",
                "    third_number: number;",
                "  }",
              ].join("\n"),
            },
          },
        ],
      },
      {
        name: "missing type annotation with enforceType: 'fix' (explicit) should auto-fix",
        options: withConnection(connections.withTag, { enforceType: "fix" }),
        code: "sql`select id from member`",
        output: "sql<{ id: number }>`select id from member`",
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "missing type annotation with default enforceType should auto-fix",
        options: withConnection(connections.withTag),
        code: "sql`select id from team`",
        output: "sql<{ id: number }>`select id from team`",
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
    ],
  });
});
