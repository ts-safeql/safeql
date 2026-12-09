import { checkSqlRule, ruleTester, setupCheckSqlRuleTester } from "./check-sql.test-utils";

const { connections, withConnection } = setupCheckSqlRuleTester();

ruleTester.run("enforceType option", checkSqlRule, {
  valid: [
    {
      name: "accepts fixed numeric literal annotations when inferLiterals is enabled",
      options: withConnection(connections.withTag, {
        inferLiterals: true,
        targets: [{ tag: "sql", transform: "{type}[]" }],
      }),
      code: "sql<{ one: 1 }[]>`SELECT 1 AS one`",
    },
    {
      name: "accepts fixed boolean literal annotations when inferLiterals is enabled",
      options: withConnection(connections.withTag, {
        inferLiterals: true,
        targets: [{ tag: "sql", transform: "{type}[]" }],
      }),
      code: "sql<{ t: true }[]>`SELECT true AS t`",
    },
    {
      name: "accepts both boolean literals as a boolean annotation when inferLiterals is disabled",
      options: withConnection(connections.withTag, {
        inferLiterals: false,
        targets: [{ tag: "sql", transform: "{type}[]" }],
      }),
      code: "sql<{ t: true | false }[]>`SELECT true AS t`",
    },
    {
      name: "accepts fixed negative numeric literal annotations when inferLiterals is enabled",
      options: withConnection(connections.withTag, {
        inferLiterals: true,
        targets: [{ tag: "sql", transform: "{type}[]" }],
      }),
      code: "sql<{ one: -1 }[]>`SELECT -1 AS one`",
    },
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
      name: "rejects a mismatched numeric literal annotation when inferLiterals is disabled",
      options: withConnection(connections.withTag, {
        inferLiterals: false,
        targets: [{ tag: "sql", transform: "{type}[]" }],
      }),
      code: "sql<{ one: 2 }[]>`SELECT 1 AS one`",
      output: "sql<{ one: number }[]>`SELECT 1 AS one`",
      errors: [{ messageId: "incorrectTypeAnnotations" }],
    },
    {
      name: "rejects a mismatched boolean literal annotation when inferLiterals is disabled",
      options: withConnection(connections.withTag, {
        inferLiterals: false,
        targets: [{ tag: "sql", transform: "{type}[]" }],
      }),
      code: "sql<{ t: false }[]>`SELECT true AS t`",
      output: "sql<{ t: boolean }[]>`SELECT true AS t`",
      errors: [{ messageId: "incorrectTypeAnnotations" }],
    },
    {
      name: "missing type annotation with enforceType: 'suggest' should provide suggestion instead of fix",
      options: withConnection(connections.withTag, { enforceType: "suggest" }),
      code: "sql`select id from member`",
      errors: [
        {
          messageId: "missingTypeAnnotations",
          suggestions: [
            {
              messageId: "missingTypeAnnotations",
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
              messageId: "incorrectTypeAnnotations",
              output: "sql<{ id: number }>`select id from member`",
            },
          ],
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
