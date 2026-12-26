import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("postgres-js queries that choose between fragments", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-postgres-js", config: {} }],
    schema: `
      CREATE TABLE team (id INTEGER PRIMARY KEY, title TEXT NOT NULL);
      CREATE TABLE member (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT,
        team_id INTEGER NOT NULL REFERENCES team (id)
      );
    `,
  });

  const accept = (name: string, code: string, options = {}) => ({
    name: `should accept ${name}`,
    options: withConnection(options),
    code: toSource(code),
  });

  const reject = (name: string, code: string, ...reports: Report[]) => ({
    ...accept(name, code),
    name: `should report ${name}`,
    errors: reports.map(({ error, at }) => ({
      messageId: "invalidQuery" as const,
      data: { error },
      ...findPosition(toSource(code), at),
    })),
  });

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
        "a choice between plain values, which is one value",
        dedent`
          function find(old: boolean) {
            return sql<{ id: number }[]>\`SELECT id FROM member WHERE id = \${old ? 1 : 2}\`;
          }
        `,
      ),
      accept(
        "any result type above the limit, or when the query is skipped",
        dedent`
          function find(full: boolean) {
            return sql<{ any: string }[]>\`
              -- @safeql maxQueryVersions=1
              SELECT id \${full ? sql\`, name\` : sql\`\`} FROM member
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
      reject(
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
      reject(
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
      reject(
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
      reject(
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
      reject(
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
      reject(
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

type Report = { error: string; at: string };

function findPosition(code: string, text: string) {
  const before = code.slice(0, code.indexOf(text)).split("\n");
  return { line: before.length, column: (before.at(-1) ?? "").length + 1 };
}

function toSource(code: string) {
  return `import postgres from "postgres";\nconst sql = postgres();\n${code}`;
}
