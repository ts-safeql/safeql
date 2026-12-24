import path from "node:path";
import dedent from "dedent";
import { describe } from "vitest";
import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

const IMPORTED_TAG = 'import { sql } from "./tag";';

const LOCAL_TAG = dedent`
  import { createSqlTag } from "slonik";
  const sql = createSqlTag({ typeAliases: { id: z.object({ id: z.number() }) } });
`;

describe("Tags made with createSqlTag", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-slonik", config: {} }],
    schema: `
      CREATE TABLE customer (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL
      );
    `,
  });

  const toSource = (code: string, tag = IMPORTED_TAG) =>
    `import { z } from "zod";\n${tag}\n${code}`;

  const accept = (name: string, code: string, tag?: string) => ({
    name: `should ${name}`,
    options: withConnection({ enforceType: "fix" }),
    code: toSource(code, tag),
  });

  const reportQuery = (name: string, code: string, tag?: string) => ({
    ...accept(name, code, tag),
    errors: [
      { messageId: "invalidQuery" as const, data: { error: 'column "missing" does not exist' } },
    ],
  });

  const toSchemaErrors = (expected: string) => [
    {
      messageId: "pluginError" as const,
      data: { error: `Zod schema does not match query result.\n\tExpected: ${expected}` },
    },
  ];

  ruleTester.run("correct queries", rules["check-sql"], {
    valid: [
      accept(
        "accept a query that uses the tag's own helpers and fragments",
        dedent`
          const where = sql.fragment\`WHERE \${sql.identifier(["id"])} = \${1}\`;
          sql.type(z.object({ name: z.string() }))\`SELECT name FROM customer \${where}\`;
        `,
      ),
      accept(
        "accept a query that matches the schema of its alias",
        'sql.typeAlias("id")`SELECT id FROM customer`;',
      ),
      accept(
        "accept a statement without rows for an empty alias",
        'sql.typeAlias("void")`DELETE FROM customer WHERE id = ${1}`;',
      ),
    ],
    invalid: [],
  });

  ruleTester.run("mistakes", rules["check-sql"], {
    valid: [],
    invalid: [
      reportQuery(
        "report an unknown column on a tag made in the same file",
        "sql.unsafe`SELECT missing FROM customer`;",
        LOCAL_TAG,
      ),
      reportQuery(
        "report an unknown column on a parameter typed with an own name for SqlTag",
        dedent`
          type Sql = SqlTag<{ id: z.ZodObject }>;
          export const find = (sql: Sql) => sql.unsafe\`SELECT missing FROM customer\`;
        `,
        'import type { SqlTag } from "slonik";',
      ),
      reportQuery(
        "report an unknown column on a tag received by a class",
        dedent`
          export class Customers {
            constructor(private readonly sql: SqlTag) {}

            find() {
              return this.sql.unsafe\`SELECT missing FROM customer\`;
            }
          }
        `,
        'import type { SqlTag } from "slonik";',
      ),
      reportQuery(
        "report an unknown column in a fragment of the tag used with Slonik's own tag",
        "sql.unsafe`SELECT id FROM customer WHERE ${missingColumn}`;",
        'import { sql } from "slonik"; import { missingColumn } from "./tag";',
      ),
      {
        ...accept(
          "correct a wrong schema",
          "sql.type(z.object({ name: z.number() }))`SELECT name FROM customer`;",
        ),
        output: toSource("sql.type(z.object({ name: z.string() }))`SELECT name FROM customer`;"),
        errors: toSchemaErrors("z.object({ name: z.string() })"),
      },
      {
        ...accept(
          "report a query that does not match the schema of its alias, without a fix",
          'sql.typeAlias("id")`SELECT name FROM customer`;',
        ),
        output: null,
        errors: toSchemaErrors("z.object({ name: z.string() })"),
      },
    ],
  });
});
