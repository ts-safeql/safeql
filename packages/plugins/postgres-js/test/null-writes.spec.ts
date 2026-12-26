import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

type ReportParams = { name: string; code: string; column: string };

describe("postgres-js helpers that write a value that can be null", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-postgres-js", config: {} }],
    schema: `
      CREATE TABLE member (
        id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        bio TEXT
      );
      CREATE TABLE event (payload JSONB NOT NULL);
    `,
  });

  const accept = (name: string, code: string) => ({
    name: `should accept ${name}`,
    options: withConnection(),
    code: toSource(code),
  });

  const report = ({ name, code, column }: ReportParams) => ({
    ...accept(name, code),
    name: `should report ${name}`,
    errors: [
      {
        messageId: "invalidQuery" as const,
        data: {
          error: dedent`
            null value in column "${column}" of relation "member" violates not-null constraint
            Hint: PostgreSQL prepares this statement but refuses it when this value is null (23502).
          `,
        },
      },
    ],
  });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      accept(
        "a row whose values cannot be null",
        dedent`
          function add(name: string, email: string) {
            return sql\`INSERT INTO member \${sql({ name, email })}\`;
          }
        `,
      ),
      accept(
        "a value that can be null in a column that accepts NULL",
        dedent`
          function update(bio: string | null, id: number) {
            return sql\`UPDATE member SET \${sql({ bio })} WHERE id = \${id}\`;
          }
        `,
      ),
      accept(
        "a value that can be null in a column that is not written",
        dedent`
          function add(name: string, email: string | null) {
            return sql\`UPDATE member SET \${sql({ name, email }, "name")}\`;
          }
        `,
      ),
      accept(
        "a value TypeScript does not know, or that can be undefined",
        dedent`
          type Input = { email?: string | null };
          function add(name: any, input: Input) {
            return sql\`INSERT INTO member \${sql({ name, email: input.email })}\`;
          }
          function rename(name: string | undefined) {
            return sql\`UPDATE member SET \${sql({ name })}\`;
          }
        `,
      ),
      accept(
        "a row in a variable whose value is checked before the write",
        dedent`
          function add(email: string, name: string | null) {
            const row = { email, name };
            if (!name) return;
            return sql\`INSERT INTO member \${sql(row)}\`;
          }
          function rename(name: string | null, id: number) {
            const row = { id, name };
            const columns = sql(row, "name");
            if (!name) return;
            return sql\`UPDATE member SET \${columns} WHERE id = \${row.id}\`;
          }
          function renameLater(name: string | null) {
            const columns = sql({ name });
            if (!name) return;
            return sql\`UPDATE member SET \${columns}\`;
          }
        `,
      ),
      accept(
        "a typed value in a variable that is checked before the write",
        dedent`
          function add(name: string | null, email: string) {
            const typed = sql.typed(name, 25);
            if (name === null) return;
            return sql\`INSERT INTO member (name, email) VALUES (\${typed}, \${email})\`;
          }
        `,
      ),
      accept(
        "a row asserted to have no null",
        dedent`
          function rename(name: string | null) {
            return sql\`UPDATE member SET \${sql({ name } as { name: string })}\`;
          }
        `,
      ),
      accept(
        "an object sent as one JSON value",
        dedent`
          function log(name: string | null, email: string) {
            return sql\`INSERT INTO event (payload) VALUES \${sql([{ name, email }])}\`;
          }
        `,
      ),
      accept(
        "an UPDATE whose WHERE matches no row when the value is null",
        dedent`
          function rename(name: string | null) {
            return sql\`UPDATE member SET \${sql({ name })} WHERE \${name}::text IS NOT NULL\`;
          }
        `,
      ),
    ],
    invalid: [
      report({
        name: "a row in an UPDATE, with the columns to write",
        code: dedent`
          function rename(id: number, name: string | null) {
            return sql\`UPDATE member SET \${sql({ id, name }, "name")} WHERE id = \${id}\`;
          }
        `,
        column: "name",
      }),
      report({
        name: "a row in an INSERT",
        code: dedent`
          function add(name: string | null, email: string) {
            return sql\`INSERT INTO member \${sql({ email, name })}\`;
          }
        `,
        column: "name",
      }),
      report({
        name: "one row among several",
        code: dedent`
          function add(email: string | null) {
            const first = { name: "Ann", email: "ann@example.com" };
            return sql\`INSERT INTO member \${sql([first, { name: "Bob", email }])}\`;
          }
        `,
        column: "email",
      }),
      report({
        name: "a row checked with satisfies",
        code: dedent`
          type Member = { name: string | null; email: string };
          function add(name: string | null, email: string) {
            return sql\`INSERT INTO member \${sql({ name, email } satisfies Member)}\`;
          }
        `,
        column: "name",
      }),
      report({
        name: "rows written as const",
        code: dedent`
          function add(name: string | null) {
            return sql\`INSERT INTO member \${sql([{ name, email: "ann@example.com" }] as const)}\`;
          }
        `,
        column: "name",
      }),
    ],
  });
});

function toSource(code: string) {
  return dedent`
    import postgres from "postgres";
    const sql = postgres();
    ${code}
  `;
}
