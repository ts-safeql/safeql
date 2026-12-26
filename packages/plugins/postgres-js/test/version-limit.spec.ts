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

  const { accept, report } = createQueryCases(withConnection);

  const reportType = (name: string, columns: string, choice: string, expected: string) => ({
    ...accept("", toSearch({ type: "", columns, choice })),
    name: `should report ${name}`,
    errors: [{ messageId: "missingTypeAnnotations" as const, data: { fix: expected } }],
    output: toSource(toSearch({ type: `<${expected}>`, columns, choice })),
  });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      accept(
        "any result type when a fragment adds a column, which others can change",
        toSearch({
          type: "<{ any: string }[]>",
          columns: "id ${a ? sql`, phone` : sql``}",
          choice: "b ? sql`AND phone IS NOT NULL` : sql`AND id = 1`",
        }),
      ),
      accept(
        "a nullable column that only an unchecked version returns as null",
        toPhone("<{ phone: string | null }[]>"),
      ),
      accept(
        "an optional column that only an unchecked version returns as null",
        toPhone("<{ phone?: string | undefined }[]>"),
        { nullAsOptional: true, nullAsUndefined: true },
      ),
      accept(
        "an optional column that is null in every version",
        toSearch({
          type: "<{ phone?: string | undefined }[]>",
          columns: "phone",
          choice: "a ? sql`AND id = 1` : sql`AND id = 2`",
        }),
        { nullAsOptional: true, nullAsUndefined: true },
      ),
      accept(
        "a nullable JSON field that only an unchecked version returns as null",
        toPhone(
          "<{ item: { phone: string | null } }[]>",
          "json_build_object('phone', phone) AS item",
        ),
      ),
    ],
    invalid: [
      report(
        "a limit written in a fragment, where it has no effect",
        dedent`
          function find(name?: string) {
            return sql\`
              SELECT id FROM venue
              \${name ? sql\`-- @safeql maxQueryVersions=1\` : sql\`\`}
            \`;
          }
        `,
        {
          at: "-- @safeql",
          error: "SafeQL reads this setting only in the query itself, not in a fragment.",
        },
      ),
      report(
        "a wrong column in a fragment that two others use",
        dedent`
          function find(a: boolean, b: boolean) {
            const noPhone = sql\`\${b ? sql\`AND item.phone IS NULL\` : sql\`\`}\`;
            return sql<{ id: number }[]>\`
              -- @safeql maxQueryVersions=1
              SELECT id FROM venue
              \${
                a
                  ? sql\`WHERE EXISTS (SELECT FROM city AS item WHERE item.id > 0 \${noPhone})\`
                  : sql\`WHERE EXISTS (SELECT FROM venue AS item WHERE true \${noPhone})\`
              }
            \`;
          }
        `,
        { at: "${noPhone}", error: "column item.phone does not exist (when `a` and `b`)" },
      ),
      {
        ...accept("", toPhone("<{ phone: string | null }>")),
        name: "should report a result type that isn't an array",
        errors: [{ messageId: "incorrectTypeAnnotations" }],
        output: toSource(toPhone("<{ phone: string | null }[]>")),
      },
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
    ],
  });
});

function toPhone(type: string, columns = "phone") {
  return toSearch({
    type,
    columns,
    choice:
      "a ? sql`AND phone IS NOT NULL` : sql`AND city_id IS NOT NULL`} ${b ? sql`AND phone > ''` : sql`AND city_id > 0`",
  });
}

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
