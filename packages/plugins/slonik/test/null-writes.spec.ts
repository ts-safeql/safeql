import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "node:path";
import { describe } from "vitest";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("Slonik fragments that write a value that can be null", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-slonik", config: {} }],
    schema: `
      CREATE TABLE member (
        id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        name TEXT NOT NULL,
        bio TEXT
      );
    `,
  });

  const accept = (name: string, code: string) => ({
    name: `should accept ${name}`,
    options: withConnection(),
    code: `import { sql } from "slonik";\n${code}`,
  });

  const report = (name: string, code: string) => ({
    ...accept(name, code),
    name: `should report ${name}`,
    errors: [
      {
        messageId: "invalidQuery" as const,
        data: {
          error: dedent`
            null value in column "name" of relation "member" violates not-null constraint
            Hint: PostgreSQL prepares this statement but refuses it when this value is null (23502).
          `,
        },
      },
    ],
  });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      accept(
        "a value checked before it is put in a fragment",
        dedent`
          export function add(name: string | null) {
            if (name === null) return;
            const values = sql.fragment\`(\${name})\`;
            return () => sql.unsafe\`INSERT INTO member (name) VALUES \${values}\`;
          }
        `,
      ),
      accept(
        "a value checked after it is put in a fragment",
        dedent`
          export function add(name: string | null) {
            const values = sql.fragment\`(\${name})\`;
            if (name === null) return;
            return sql.unsafe\`INSERT INTO member (name) VALUES \${values}\`;
          }
        `,
      ),
      accept(
        "a value checked after it is put in a fragment inside another fragment",
        dedent`
          export function add(name: string | null) {
            const value = sql.fragment\`\${name}\`;
            if (name === null) return;
            return sql.unsafe\`INSERT INTO member (name) VALUES \${sql.fragment\`(\${value})\`}\`;
          }
        `,
      ),
      accept(
        "a value checked after it is put in a list for sql.join",
        dedent`
          export function update(name: string | null, bio: string | null) {
            const assignments = [sql.fragment\`name = \${name}\`, sql.fragment\`bio = \${bio}\`];
            if (name === null) return;
            return sql.unsafe\`UPDATE member SET \${sql.join(assignments, sql.fragment\`, \`)}\`;
          }
        `,
      ),
    ],
    invalid: [
      report(
        "a value in a fragment written in the query",
        dedent`
          export const add = (name: string | null) =>
            sql.unsafe\`INSERT INTO member (name) VALUES \${sql.fragment\`(\${name})\`}\`;
        `,
      ),
      report(
        "a value written next to a fragment in a variable",
        dedent`
          export function update(name: string | null, bio: string | null) {
            const assignment = sql.fragment\`bio = \${bio}\`;
            return sql.unsafe\`UPDATE member SET \${sql.join([assignment, sql.fragment\`name = \${name}\`], sql.fragment\`, \`)}\`;
          }
        `,
      ),
    ],
  });
});
