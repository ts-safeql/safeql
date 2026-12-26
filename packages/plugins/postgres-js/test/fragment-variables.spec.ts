import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";
import { createQueryCases } from "./query-cases";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("postgres-js fragments held in a variable", () => {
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
        "a filter chosen before the query",
        dedent`
          function find(name: string | undefined) {
            const filter = name ? sql\`WHERE name = \${name}\` : sql\`\`;
            return sql<{ id: number }[]>\`SELECT id FROM member \${filter}\`;
          }
        `,
      ),
      accept(
        "a column chosen before the query, used by two queries",
        dedent`
          function find(full: boolean) {
            const extra = full ? sql\`, name\` : sql\`\`;
            return [
              sql<{ id: number }[] | { id: number; name: string }[]>\`SELECT id \${extra} FROM member\`,
              sql<{ id: number }[]>\`SELECT id FROM (SELECT id \${extra} FROM member) m\`,
            ];
          }
        `,
      ),
      accept(
        "a variable whose fragment has a choice in it",
        dedent`
          function find(exact: boolean, name: string) {
            const filter = sql\`WHERE name \${exact ? sql\`=\` : sql\`LIKE\`} \${name}\`;
            return sql<{ id: number }[]>\`SELECT id FROM member \${filter}\`;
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
        "a wrong column at the place that uses the variable",
        dedent`
          function find(name: string | undefined) {
            const filter = name ? sql\`WHERE nam = \${name}\` : sql\`\`;
            return sql<{ id: number }[]>\`SELECT id FROM member \${filter}\`;
          }
        `,
        {
          at: "${filter}",
          error: dedent`
            column "nam" does not exist (when \`name\`)
            Hint: Perhaps you meant to reference the column "member.name".
          `,
        },
      ),
    ],
  });
});
