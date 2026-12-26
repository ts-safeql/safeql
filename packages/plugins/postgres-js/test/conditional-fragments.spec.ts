import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";
import { createQueryCases, toSource } from "./query-cases";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("postgres-js queries that choose between fragments", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-postgres-js", config: {} }],
    schema: `
      CREATE TYPE mood AS ENUM ('sad', 'happy');
      CREATE TABLE team (id INTEGER PRIMARY KEY, title TEXT NOT NULL, tags TEXT[]);
      CREATE TABLE member (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT,
        mood mood NOT NULL,
        settings JSONB NOT NULL,
        team_id INTEGER NOT NULL REFERENCES team (id)
      );
    `,
  });

  const { accept, report } = createQueryCases(withConnection);

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      accept(
        "an optional filter, which keeps the result type",
        dedent`
          function find(name: string | undefined) {
            return sql<{ id: number }[]>\`
              SELECT id FROM member \${name ? sql\`WHERE name = \${name}\` : sql\`\`}
            \`;
          }
        `,
      ),
      accept(
        "an order picked from a list of columns",
        dedent`
          function list(order: "name" | "email" | "id") {
            return sql<{ id: number }[]>\`
              SELECT id FROM member
              ORDER BY \${order === "name" ? sql\`name\` : order === "email" ? sql\`email\` : sql\`id\`}
            \`;
          }
        `,
      ),
      accept(
        "a choice with a type assertion",
        dedent`
          function find(first: boolean) {
            return sql<{ id: number }[]>\`
              SELECT id FROM member
              \${(first ? sql\`WHERE id = 1\` : sql\`\`) as postgres.PendingQuery<postgres.Row[]>}
            \`;
          }
        `,
      ),
      accept(
        "a choice inside a fragment",
        dedent`
          function find(name: string | undefined, exact: boolean) {
            return sql<{ id: number }[]>\`
              SELECT id FROM member
              \${name ? sql\`WHERE name \${exact ? sql\`=\` : sql\`LIKE\`} \${name}\` : sql\`\`}
            \`;
          }
        `,
      ),
      accept(
        "a choice between plain values, which is one value",
        dedent`
          function find(old: boolean) {
            return sql<{ id: number }[]>\`SELECT id FROM member WHERE id = \${old ? 1 : 2}\`;
          }
        `,
      ),
      accept(
        "a join and a filter behind the same condition",
        dedent`
          function find(city: string | undefined) {
            return sql<{ id: number }[]>\`
              SELECT member.id FROM member
              \${city ? sql\`JOIN team ON team.id = member.team_id\` : sql\`\`}
              WHERE true \${!city ? sql\`\` : sql\`AND team.title = \${city}\`}
            \`;
          }
        `,
      ),
      accept(
        "an optional column, whose result type is a union of arrays",
        dedent`
          function find(full: boolean) {
            return sql<{ id: number }[] | { id: number; name: string }[]>\`
              SELECT id \${full ? sql\`, name\` : sql\`\`} FROM member
            \`;
          }
        `,
      ),
      accept(
        "a union in any order, and an array of a union",
        dedent`
          type Short = { id: number };
          type Full = { id: number; name: string };
          function find(full: boolean) {
            return sql<Full[] | Short[]>\`
              SELECT id \${full ? sql\`, name\` : sql\`\`} FROM member
            \`;
          }
          function list(full: boolean) {
            return sql<(Short | Full)[]>\`
              SELECT id \${full ? sql\`, name\` : sql\`\`} FROM member
            \`;
          }
        `,
      ),
      accept(
        "a column and its join behind the same condition",
        dedent`
          function find(withTeam: boolean) {
            return sql<{ id: number }[] | { id: number; title: string }[]>\`
              SELECT member.id \${withTeam ? sql\`, team.title\` : sql\`\`}
              FROM member
              \${withTeam ? sql\`JOIN team ON team.id = member.team_id\` : sql\`\`}
            \`;
          }
        `,
      ),
      accept(
        "an optional field for an optional column, and a union for a column that changes type",
        dedent`
          function find(full: boolean) {
            return sql<{ id: number; name?: string }[]>\`
              SELECT id \${full ? sql\`, name\` : sql\`\`} FROM member
            \`;
          }
          function label(byMood: boolean) {
            return sql<{ value: string }[]>\`
              SELECT \${byMood ? sql\`mood\` : sql\`name\`} AS value FROM member
            \`;
          }
          function pick(byName: boolean) {
            return sql<{ value: string | number }[]>\`
              SELECT \${byName ? sql\`name\` : sql\`id\`} AS value FROM member
            \`;
          }
        `,
      ),
      accept(
        "a column that can be null in one version only",
        dedent`
          function find(withEmail: boolean) {
            return sql<{ contact: string | null }[]>\`
              SELECT \${withEmail ? sql\`email\` : sql\`name\`} AS contact FROM member
            \`;
          }
        `,
      ),
      accept(
        "an optional RETURNING",
        dedent`
          function rename(name: string, returns: boolean) {
            return sql<{ id: number }[]>\`
              UPDATE member SET name = \${name} \${returns ? sql\`RETURNING id\` : sql\`\`}
            \`;
          }
        `,
      ),
      accept(
        "a fragment used in place of a missing value",
        dedent`
          function find(id: number | undefined, name: string | null) {
            return sql<{ id: number }[]>\`
              SELECT id FROM member WHERE id = \${id || sql\`1\`} AND name = \${name ?? sql\`'a'\`}
            \`;
          }
        `,
      ),
      accept(
        "a fallback for a value that a fragment writes to a NOT NULL column",
        dedent`
          function rename(name: string | null) {
            return sql\`UPDATE member SET \${sql\`name = \${name ?? sql\`'a'\`}\`}\`;
          }
        `,
      ),
      accept(
        "a fallback for a fragment that is only used with a value",
        dedent`
          function rename(name: string | null) {
            return sql\`UPDATE member SET name = \${(name && sql\`lower(\${name})\`) || sql\`'a'\`}\`;
          }
        `,
      ),
      accept(
        "a fallback for a fragment that is null or undefined on one side",
        dedent`
          function find(first: boolean) {
            return [
              sql<{ id: number }[]>\`
                SELECT id FROM member WHERE id = \${(first ? null : sql\`1\`) ?? sql\`2\`}
              \`,
              sql<{ id: number }[]>\`
                SELECT id FROM member WHERE id = \${(first ? sql\`1\` : undefined) ?? sql\`2\`}
              \`,
            ];
          }
        `,
      ),
      accept(
        "a fallback for one of two values that may be missing",
        dedent`
          function find(first: boolean, name?: string, other?: string) {
            return sql<{ id: number }[]>\`
              SELECT id FROM member WHERE name = \${(first ? name : other) ?? sql\`'a'\`}
            \`;
          }
        `,
      ),
      accept(
        "a value helper or null",
        dedent`
          function save(tags: string[] | null) {
            return sql\`UPDATE team SET tags = \${tags ? sql.array(tags) : null} WHERE id = 1\`;
          }
        `,
      ),
      accept(
        "conditions that ask the same thing in different ways",
        dedent`
          function find(team: number | null | undefined) {
            return sql<{ id: number }[] | { id: number; title: string }[]>\`
              SELECT member.id \${team == null ? sql\`\` : sql\`, team.title\`}
              FROM member
              \${team === undefined || null === team ? sql\`\` : sql\`JOIN team ON team.id = \${team}\`}
            \`;
          }
          function list(mode: "short" | "full") {
            return sql<{ id: number }[] | { id: number; title: string }[]>\`
              SELECT member.id \${mode === "full" ? sql\`, team.title\` : sql\`\`}
              FROM member
              \${mode !== 'full' ? sql\`\` : sql\`JOIN team ON team.id = member.team_id\`}
            \`;
          }
        `,
      ),
      accept(
        "an enum member compared in both ways",
        dedent`
          enum Mode { Short, Full }
          function find(mode: Mode) {
            return sql<{ id: number }[] | { id: number; title: string }[]>\`
              SELECT member.id \${mode === Mode.Full ? sql\`, team.title\` : sql\`\`}
              FROM member
              \${mode !== Mode.Full ? sql\`\` : sql\`JOIN team ON team.id = member.team_id\`}
            \`;
          }
        `,
      ),
      accept(
        "any result type above the limit when two fragments change it, or when the query is skipped",
        dedent`
          function find(full: boolean, contact: boolean) {
            return sql<{ any: string }[]>\`
              -- @safeql maxQueryVersions=1
              SELECT id \${full ? sql\`, name\` : sql\`\`} \${contact ? sql\`, email\` : sql\`\`} FROM member
            \`;
          }
          function skip(full: boolean) {
            return sql\`
              -- @safeql maxQueryVersions=0
              SELECT id \${full ? sql\`, nope\` : sql\`\`} FROM member
            \`;
          }
        `,
      ),
      accept(
        "a query with a choice when the setting skips them",
        dedent`
          function find(full: boolean) {
            return sql\`SELECT id \${full ? sql\`, nope\` : sql\`\`} FROM member\`;
          }
        `,
        { maxQueryVersions: 0 },
      ),
    ],
    invalid: [
      {
        ...accept("", toJsonOrText("")),
        name: "should suggest any for a column that is JSON in one version",
        errors: [{ messageId: "missingTypeAnnotations", data: { fix: "{ value: any }[]" } }],
        output: toSource(toJsonOrText("<{ value: any }[]>")),
      },
      {
        ...accept("", toOptionalColumn("{ id: number }[]")),
        name: "should report a type that leaves out the column of one version",
        errors: [{ messageId: "incorrectTypeAnnotations" }],
        output: toSource(toOptionalColumn("{ id: number }[] | { id: number; name: string }[]")),
      },
      {
        ...accept(
          "",
          "const find = (full: boolean) => sql`SELECT id ${full ? sql`, name` : sql``} FROM member`;",
        ),
        name: "should suggest a union for a query without a type",
        errors: [
          {
            messageId: "missingTypeAnnotations",
            data: { fix: "{ id: number }[] | { id: number; name: string }[]" },
          },
        ],
        output: toSource(
          "const find = (full: boolean) => sql<{ id: number }[] | { id: number; name: string }[]>`SELECT id ${full ? sql`, name` : sql``} FROM member`;",
        ),
      },
      {
        ...accept("", toFilters("string")),
        name: "should report a wrong type in a query with several filters",
        errors: [
          {
            messageId: "incorrectTypeAnnotations",
            data: {
              diff: dedent`
                Type annotation doesn't match the query (- annotation, + query):

                  {
                -   id: string;
                +   id: number;
                  }[]
              `,
            },
          },
        ],
        output: toSource(toFilters("number")),
      },
      report(
        "a wrong column in a fragment, with the condition that adds it",
        dedent`
          function find(name: string, full: boolean, old: boolean) {
            return sql<{ id: number }[]>\`
              SELECT id FROM member
              WHERE true
              \${full ? sql\`AND nam = \${name}\` : sql\`\`}
              \${old ? sql\`AND id < 10\` : sql\`\`}
            \`;
          }
        `,
        {
          at: "nam =",
          error: dedent`
            column "nam" does not exist (when \`full\`)
            Hint: Perhaps you meant to reference the column "member.name".
          `,
        },
      ),
      report(
        "an error outside the fragments once and without a condition",
        dedent`
          function find(name: string | undefined, old: boolean) {
            return sql<{ id: number }[]>\`
              SELECT idd FROM member
              WHERE true
              \${name ? sql\`AND name = \${name}\` : sql\`\`}
              \${old ? sql\`AND id < 10\` : sql\`\`}
            \`;
          }
        `,
        {
          at: "idd",
          error: dedent`
            column "idd" does not exist
            Hint: Perhaps you meant to reference the column "member.id".
          `,
        },
      ),
      report(
        "a join that makes a column ambiguous",
        dedent`
          function find(withTeam: boolean) {
            return sql<{ id: number }[]>\`
              SELECT id FROM member
              \${withTeam ? sql\`JOIN team ON team.id = member.team_id\` : sql\`\`}
            \`;
          }
        `,
        { at: "id FROM", error: 'column reference "id" is ambiguous (when `withTeam`)' },
      ),
      report(
        "a null value that a fragment writes to a NOT NULL column",
        dedent`
          function rename(name: string | null, all: boolean) {
            return sql\`UPDATE member SET id = id \${all ? sql\`, name = \${name}\` : sql\`\`}\`;
          }
        `,
        {
          at: "${name}",
          error: dedent`
            null value in column "name" of relation "member" violates not-null constraint (when \`all\`)
            Hint: PostgreSQL prepares this statement but refuses it when this value is null (23502).
          `,
        },
      ),
      report(
        "a wrong column name in the helper of one version",
        dedent`
          function find(full: boolean) {
            return sql\`SELECT \${full ? sql(["name"]) : sql(["nam"])} FROM member\`;
          }
        `,
        {
          at: 'nam"])',
          error: dedent`
            column "nam" does not exist (when \`!full\`)
            Hint: Perhaps you meant to reference the column "member.name".
          `,
        },
      ),
      report(
        "a missing default for a column that is not always given",
        dedent`
          function add(name: string | undefined) {
            return sql\`INSERT INTO team (id, title) VALUES (1, \${name ?? sql\`DEFAULT\`})\`;
          }
        `,
        {
          at: "INSERT",
          error: dedent`
            null value in column "title" violates not-null constraint (when \`name == null\`)
            Hint: Column "title" is not nullable and has no default value.
          `,
        },
      ),
      report(
        "a fragment after &&, which sends the condition itself when it is false",
        dedent`
          function find(active: boolean) {
            return sql\`SELECT id FROM member WHERE true \${active && sql\`AND id > 1\`}\`;
          }
        `,
        { at: "active &&", error: 'syntax error at or near "$1" (when `!active`)' },
      ),
      report(
        "a null value before &&, which a NOT NULL column gets",
        dedent`
          function rename(name: string | null) {
            return sql\`UPDATE member SET name = \${name && sql\`lower(\${name})\`}\`;
          }
        `,
        {
          at: "name && sql",
          error: dedent`
            null value in column "name" of relation "member" violates not-null constraint (when \`!name\`)
            Hint: PostgreSQL prepares this statement but refuses it when this value is null (23502).
          `,
        },
      ),
      report(
        "a wrong column in a fragment used in place of a missing value",
        dedent`
          function find(id: number | undefined) {
            return sql\`SELECT id FROM member WHERE id = \${id ?? sql\`idd\`}\`;
          }
        `,
        {
          at: "idd",
          error: dedent`
            column "idd" does not exist (when \`id == null\`)
            Hint: Perhaps you meant to reference the column "member.id".
          `,
        },
      ),
      report(
        "a wrong column in a fragment that needs two conditions",
        dedent`
          function find(name?: string, exact?: boolean) {
            return sql\`
              SELECT id FROM member
              WHERE true
              \${name ? sql\`AND name LIKE \${name}\` : sql\`\`}
              \${name && exact ? sql\`AND nam = \${name}\` : sql\`\`}
            \`;
          }
        `,
        {
          at: "nam =",
          error: dedent`
            column "nam" does not exist (when \`name\` and \`exact\`)
            Hint: Perhaps you meant to reference the column "member.name".
          `,
        },
      ),
      report(
        "a condition with its parentheses",
        dedent`
          function find(order?: string) {
            return sql\`SELECT id FROM member \${(order ?? "asc") === "asc" ? sql\`WHERE nope\` : sql\`\`}\`;
          }
        `,
        {
          at: "nope",
          error: dedent`
            column "nope" does not exist (when \`(order ?? "asc") === "asc"\`)
            Hint: Perhaps you meant to reference the column "member.name".
          `,
        },
      ),
      report(
        "a wrong column in a fragment above the limit",
        dedent`
          function find(full: boolean) {
            return sql\`
              -- @safeql maxQueryVersions=1
              SELECT id \${full ? sql\`, nope\` : sql\`\`} FROM member
            \`;
          }
        `,
        {
          at: "nope",
          error: dedent`
            column "nope" does not exist (when \`full\`)
            Hint: Perhaps you meant to reference the column "member.name".
          `,
        },
      ),
      report(
        "a wrong column above the limit, in a fragment that needs two conditions",
        dedent`
          function find(a: boolean, b: boolean, c: boolean) {
            return sql\`
              -- @safeql maxQueryVersions=4
              SELECT id FROM member
              WHERE true
              \${a ? sql\`AND id > 1\` : sql\`\`}
              \${b ? sql\`AND id > 2\` : sql\`\`}
              \${c ? sql\`AND id > 3\` : sql\`\`}
              \${a && b ? sql\`AND nope\` : sql\`\`}
            \`;
          }
        `,
        {
          at: "nope",
          error: dedent`
            column "nope" does not exist (when \`a\` and \`b\`)
            Hint: Perhaps you meant to reference the column "member.name".
          `,
        },
      ),
      report(
        "a wrong column above the limit, in a fragment that either of two conditions leads to",
        dedent`
          function find(name?: string, email?: string) {
            return sql\`
              -- @safeql maxQueryVersions=1
              SELECT id FROM member
              \${name || email ? sql\`WHERE \${name ? sql\`nam = \${name}\` : sql\`true\`}\` : sql\`\`}
            \`;
          }
        `,
        {
          at: "nam =",
          error: dedent`
            column "nam" does not exist (when \`name\`)
            Hint: Perhaps you meant to reference the column "member.name".
          `,
        },
      ),
      report(
        "a wrong column above the limit, after a choice that needs both conditions",
        dedent`
          function find(from?: number, to?: number) {
            return sql\`
              -- @safeql maxQueryVersions=1
              SELECT id FROM member
              \${from && to ? sql\`WHERE id > \${from}\` : from ? sql\`WHERE idd > \${from}\` : sql\`\`}
            \`;
          }
        `,
        {
          at: "idd",
          error: dedent`
            column "idd" does not exist (when \`from\` and \`!to\`)
            Hint: Perhaps you meant to reference the column "member.id".
          `,
        },
      ),
      report(
        "a setting comment it cannot read",
        dedent`
          const query = sql\`
            -- @safeql maxVersions=1
            SELECT id FROM member
          \`;
        `,
        {
          at: "-- @safeql",
          error:
            'SafeQL can\'t read "-- @safeql maxVersions=1". Write it like "-- @safeql maxQueryVersions=256".',
        },
      ),
    ],
  });
});

function toJsonOrText(type: string) {
  return `const find = (full: boolean) => sql${type}\`SELECT \${full ? sql\`settings\` : sql\`name\`} AS value FROM member\`;`;
}

function toOptionalColumn(type: string) {
  return `const find = (full: boolean) => sql<${type}>\`SELECT id \${full ? sql\`, name\` : sql\`\`} FROM member\`;`;
}

function toFilters(idType: string) {
  return dedent`
    function find(a?: number | null, b?: string | null, c?: string | null, d?: number | null) {
      return sql<{ id: ${idType} }[]>\`
        SELECT id FROM member
        WHERE true
        \${a != null ? sql\`AND id = \${a}\` : sql\`\`}
        \${b != null ? sql\`AND name = \${b}\` : sql\`\`}
        \${c != null ? sql\`AND email = \${c}\` : sql\`\`}
        \${d != null ? sql\`AND team_id = \${d}\` : sql\`\`}
      \`;
    }
  `;
}
