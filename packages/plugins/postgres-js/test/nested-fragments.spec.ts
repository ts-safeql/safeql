import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";
import { createQueryCases } from "./query-cases";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("postgres-js fragments inside a query", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-postgres-js", config: {} }],
    schema: `
      CREATE TABLE member (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT);
    `,
  });

  const { accept, report } = createQueryCases(withConnection);

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      accept(
        "a fallback in a fragment, which makes the result never null",
        'sql<{ email: string }[]>`SELECT ${sql`coalesce(email, ${"none"})`} AS email FROM member`;',
      ),
      accept(
        "an escaped quote in a fragment",
        "sql<{ id: number }[]>`SELECT id FROM member ${sql`WHERE name = E'\\\\''`}`;",
      ),
      accept(
        "a column name or a fragment from elsewhere inside a fragment",
        dedent`
          function find(column: string, filter: postgres.Fragment) {
            return [
              sql<{ id: number }[]>\`SELECT id FROM member \${sql\`ORDER BY \${sql(column)}\`}\`,
              sql<{ id: number }[]>\`SELECT id FROM member \${sql\`WHERE \${filter}\`}\`,
            ];
          }
        `,
      ),
      accept(
        "a value in a variable's fragment that is checked for null before the query",
        dedent`
          function rename(name: string | null) {
            const change = sql\`name = \${name}\`;
            if (name === null) return;
            return sql\`UPDATE member SET \${change}\`;
          }
        `,
      ),
    ],
    invalid: [
      report(
        "a null value that a fragment writes to a NOT NULL column",
        dedent`
          function rename(id: number, name: string | null) {
            return sql\`UPDATE member SET \${sql\`name = \${name}\`} WHERE id = \${id}\`;
          }
        `,
        {
          at: "${name}",
          error: dedent`
            null value in column "name" of relation "member" violates not-null constraint
            Hint: PostgreSQL prepares this statement but refuses it when this value is null (23502).
          `,
        },
      ),
      report(
        "the exact place of an error in a fragment",
        "sql`SELECT id FROM member ${sql`WHERE name = 'a' AND id = true`}`;",
        {
          at: "= true",
          error: dedent`
            operator does not exist: integer = boolean
            Hint: No operator matches the given name and argument types. You might need to add explicit type casts.
          `,
        },
      ),
      report(
        "the exact place of an error after a fragment",
        "sql`SELECT id FROM member ${sql`WHERE name = ${'a'}`} AND id = true`;",
        {
          at: "= true",
          error: dedent`
            operator does not exist: integer = boolean
            Hint: No operator matches the given name and argument types. You might need to add explicit type casts.
          `,
        },
      ),
      report(
        "an error of a fragment in a variable at the place that uses it",
        dedent`
          const filter = sql\`WHERE nam = \${"a"}\`;
          sql\`SELECT id FROM member \${filter}\`;
        `,
        {
          at: "${filter}",
          error: dedent`
            column "nam" does not exist
            Hint: Perhaps you meant to reference the column "member.name".
          `,
        },
      ),
    ],
  });
});
