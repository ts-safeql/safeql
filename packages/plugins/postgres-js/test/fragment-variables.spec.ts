import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";
import { createQueryCases } from "./query-cases";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));
const looseRuleTester = createPluginRuleTester(path.resolve(__dirname, "./loose-ts-fixture"));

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
        "a filter in a variable that only another variable chooses",
        dedent`
          function find(id: number, all: boolean) {
            const byId = sql\`WHERE id = \${id}\`;
            const filter = all ? sql\`\` : byId;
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
      ...["db.one", "db.first({})"].map((tag) =>
        accept(
          `a filter in a variable that only the client's own tag ${tag} uses`,
          dedent`
            type Tag = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
            type Database = postgres.Sql & { one: Tag; first(options: object): Tag };

            function find(db: Database, id: number) {
              const filter = db\`WHERE id = \${id}\`;
              return ${tag}\`SELECT id FROM member \${filter}\`;
            }
          `,
        ),
      ),
      accept(
        "columns that another file chooses",
        dedent`
          import { mailColumn, nameColumn } from "./fragments";
          type Row = { id: number; name?: string; email?: string | null };
          sql<Row[]>\`SELECT id \${nameColumn} \${mailColumn} FROM member\`;
        `,
      ),
      accept(
        "a variable that may be null, with a fallback",
        dedent`
          function find(name: string | undefined) {
            const filter = name ? sql\`WHERE name = \${name}\` : null;
            return [
              sql<{ id: number }[]>\`SELECT id FROM member \${filter ?? sql\`\`}\`,
              sql<{ id: number }[]>\`SELECT id FROM member \${filter ? filter : sql\`\`}\`,
            ];
          }
        `,
      ),
      ...[
        { kept: "Boolean(name)", written: "name" },
        { kept: "names.length > 1", written: "names.length > 1" },
      ].map(({ kept, written }) => {
        return accept(
          `the condition ${kept} kept in a variable, used beside ${written}`,
          dedent`
            function find(names: string[], name: string | undefined) {
              const isJoined = ${kept};
              return sql<{ id: number }[]>\`
                SELECT member.id
                FROM member \${isJoined ? sql\`JOIN member friend ON friend.id = member.id\` : sql\`\`}
                WHERE true \${${written} ? sql\`AND friend.name IS NOT NULL\` : sql\`\`}
              \`;
            }
          `,
        );
      }),
      accept(
        "a condition kept in a variable and written out",
        dedent`
          function find(name: string | undefined) {
            const isNamed = name !== undefined;
            return sql<{ id: number }[]>\`
              SELECT member.id
              FROM member \${isNamed ? sql\`JOIN member friend ON friend.id = member.id\` : sql\`\`}
              WHERE true \${name !== undefined ? sql\`AND friend.name = \${name}\` : sql\`\`}
            \`;
          }
        `,
      ),
    ],
    invalid: [
      report(
        "a wrong query whose rows another query uses",
        dedent`
          async function find() {
            const query = sql<{ id: number }[]>\`SELECT missing_column FROM member\`;
            const rows = await query;
            return sql<{ id: number }[]>\`SELECT id FROM member WHERE id = \${rows.length}\`;
          }
        `,
        { at: "missing_column", error: 'column "missing_column" does not exist' },
      ),
      report(
        "a wrong query that another library's tag uses",
        dedent`
          declare function html(strings: TemplateStringsArray, ...values: unknown[]): string;
          const query = sql<{ id: number }[]>\`SELECT missing_column FROM member\`;
          html\`<ul>\${query.then((rows) => rows.length)}</ul>\`;
        `,
        { at: "missing_column", error: 'column "missing_column" does not exist' },
      ),
      report(
        "a wrong query that is chosen before another query awaits it",
        dedent`
          async function find(all: boolean) {
            const query = all
              ? sql<{ id: number }[]>\`SELECT id FROM member\`
              : sql<{ id: number }[]>\`SELECT missing_column FROM member\`;
            return sql<{ id: number }[]>\`SELECT id FROM member WHERE id = \${(await query).length}\`;
          }
        `,
        { at: "missing_column", error: 'column "missing_column" does not exist' },
      ),
      report(
        "a column whose join depends on the opposite of another call",
        dedent`
          declare function takeFlag(): boolean;
          const first = !takeFlag();
          const second = !takeFlag();
          sql<{ id: number }[]>\`
            SELECT member.id
            FROM member \${first ? sql\`JOIN member friend ON friend.id = member.id\` : sql\`\`}
            WHERE true \${second ? sql\`AND friend.id > 1\` : sql\`\`}
          \`;
        `,
        {
          at: "friend.id > 1",
          error:
            'missing FROM-clause entry for table "friend" (when `takeFlag()` and `!takeFlag()`)',
        },
      ),
      report(
        "a column whose join depends on another call of the same function",
        dedent`
          declare function takeFlag(): boolean;
          const first = takeFlag();
          const second = takeFlag();
          sql<{ id: number }[]>\`
            SELECT member.id
            FROM member \${first ? sql\`JOIN member friend ON friend.id = member.id\` : sql\`\`}
            WHERE true \${second ? sql\`AND friend.id > 1\` : sql\`\`}
          \`;
        `,
        {
          at: "friend.id > 1",
          error: 'missing FROM-clause entry for table "friend" (when `!first` and `second`)',
        },
      ),
      report(
        "a wrong column behind a condition that a template tag returns",
        dedent`
          declare function isOn(flag: TemplateStringsArray): boolean;
          sql<{ id: number }[]>\`
            SELECT id FROM member \${isOn\`search\` ? sql\`\` : sql\`WHERE nope\`}
          \`;
        `,
        {
          at: "nope",
          error: dedent`
            column "nope" does not exist (when \`!isOn\`search\`\`)
            Hint: Perhaps you meant to reference the column "member.name".
          `,
        },
      ),
      report(
        "a wrong column that another file chooses, with its condition",
        dedent`
          import { invalidColumn } from "./fragments";
          sql\`SELECT id \${invalidColumn} FROM member\`;
        `,
        {
          at: "${invalidColumn}",
          error: dedent`
            column "mail" does not exist (when \`hasMail\`)
            Hint: Perhaps you meant to reference the column "member.email".
          `,
        },
      ),
      report(
        "a wrong column above the limit, in filters that build on each other",
        dedent`
          function find(a: boolean, b: boolean, c: boolean) {
            const start = sql\`WHERE true\`;
            const first = a ? sql\`\${start} AND nam = 'a'\` : start;
            const second = b ? sql\`\${first} AND id > 1\` : first;
            const third = c ? sql\`\${second} AND id > 2\` : second;
            return sql\`
              -- @safeql maxQueryVersions=2
              SELECT id FROM member \${third}
            \`;
          }
        `,
        {
          at: "${third}",
          error: dedent`
            column "nam" does not exist (when \`a\`)
            Hint: Perhaps you meant to reference the column "member.name".
          `,
        },
      ),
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

  looseRuleTester.run("check-sql without strict mode", rules["check-sql"], {
    valid: [
      accept(
        "a join that is always there",
        dedent`
          const join = sql\`JOIN member friend ON friend.id = member.id\`;
          sql<{ id: number }[]>\`SELECT friend.id FROM member \${join ? join : sql\`\`}\`;
        `,
      ),
    ],
    invalid: [],
  });
});
