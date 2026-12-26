import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";
import { createQueryCases, toSource } from "./query-cases";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("postgres-js queries with more versions than the limit", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-postgres-js", config: {} }],
    schema: `
      CREATE TABLE city (id INTEGER PRIMARY KEY, label TEXT NOT NULL);
      CREATE TABLE venue (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        phone TEXT,
        city_id INTEGER NOT NULL REFERENCES city (id)
      );
    `,
  });

  const { accept } = createQueryCases(withConnection);

  const reportType = (name: string, columns: string, choice: string, expected: string) => ({
    ...accept("", toSearch({ type: "", columns, choice })),
    name: `should report ${name}`,
    errors: [{ messageId: "missingTypeAnnotations" as const, data: { fix: expected } }],
    output: toSource(toSearch({ type: `<${expected}>`, columns, choice })),
  });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      accept(
        "any result type when two fragments that change it can be used together",
        toSearch({
          type: "<{ any: string }[]>",
          columns: "id ${a ? sql`, title` : sql``} ${b ? sql`, phone` : sql``}",
          choice: "c ? sql`AND id = 1` : sql``",
        }),
      ),
    ],
    invalid: [
      reportType(
        "the result type when the fragments only filter and sort the rows",
        "id, phone",
        "a ? sql`AND phone IS NOT NULL ORDER BY title` : sql`ORDER BY id`",
        "{ id: number; phone: string | null }[]",
      ),
      reportType(
        "the result type when one fragment removes a filter",
        "phone",
        "a ? sql`` : sql`AND phone IS NOT NULL`",
        "{ phone: string | null }[]",
      ),
      reportType(
        "the result type when two fragments each remove a filter on one column",
        "phone",
        "a ? sql`` : sql`AND phone IS NOT NULL`} ${b ? sql`` : sql`AND phone > ''`",
        "{ phone: string | null }[]",
      ),
      reportType(
        "a union when only one fragment adds a column",
        "id ${a ? sql`, title` : sql``}",
        "b ? sql`AND id = 2` : sql``",
        "{ id: number }[] | { id: number; title: string }[]",
      ),
      reportType(
        "a union when two fragments that change the result are never used together",
        "id ${a ? sql`, title` : b ? sql`, phone` : sql``}",
        "c ? sql`AND id = 2` : sql``",
        "{ id: number }[] | { id: number; title: string }[] | { id: number; phone: string | null }[]",
      ),
    ],
  });
});

type Search = { type: string; columns: string; choice: string };

function toSearch({ type, columns, choice }: Search) {
  return dedent`
    function search(a: boolean, b: boolean, c: boolean, title?: string, city?: number) {
      return sql${type}\`
        -- @safeql maxQueryVersions=2
        SELECT ${columns}
        FROM venue
        WHERE true
        \${title ? sql\`AND title = \${title}\` : sql\`\`}
        \${city ? sql\`AND city_id = \${city}\` : sql\`\`}
        \${${choice}}
      \`;
    }
  `;
}
