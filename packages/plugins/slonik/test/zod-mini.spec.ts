import path from "node:path";
import dedent from "dedent";
import { describe } from "vitest";
import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("zod/mini schemas of Slonik queries", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-slonik", config: {} }],
    schema: `
      CREATE TABLE person (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        bio TEXT,
        tags TEXT[] NOT NULL
      );
    `,
  });

  const toSource = (code: string) =>
    `import { sql } from "slonik"; import * as z from "zod/mini";\n${code}`;

  const accept = (name: string, code: string) => ({
    name: `should accept ${name}`,
    options: withConnection(),
    code: toSource(code),
  });

  const fix = (name: string, code: string, output: string, expected: string) => ({
    name: `should ${name}`,
    options: withConnection({ enforceType: "fix" }),
    code: toSource(code),
    output: toSource(output),
    errors: [
      {
        messageId: "pluginError" as const,
        data: { error: `Zod schema does not match query result.\n\tExpected: ${expected}` },
      },
    ],
  });

  ruleTester.run("a schema that accepts the rows", rules["check-sql"], {
    valid: [
      accept(
        "nullable, array and checked fields",
        dedent`
          sql.type(z.object({
            name: z.string().check(z.minLength(1)),
            bio: z.nullable(z.string()),
            tags: z.array(z.string()),
          }))\`SELECT name, bio, tags FROM person\`;
        `,
      ),
      accept(
        "a field that changes the value it receives",
        "sql.type(z.object({ id: z.pipe(z.number(), z.transform(String)) }))`SELECT id FROM person`;",
      ),
      accept(
        "a schema declared by its output type",
        dedent`
          declare const Person: z.ZodMiniType<{ id: number; bio: string | null }>;
          sql.type(Person)\`SELECT id, bio FROM person\`;
        `,
      ),
    ],
    invalid: [],
  });

  ruleTester.run("a wrong schema", rules["check-sql"], {
    valid: [],
    invalid: [
      fix(
        "wrap a field that lacks null in z.nullable and keep its checks",
        "sql.type(z.object({ bio: z.string().check(z.maxLength(200)) }))`SELECT bio FROM person`;",
        "sql.type(z.object({ bio: z.nullable(z.string().check(z.maxLength(200))) }))`SELECT bio FROM person`;",
        "z.object({ bio: z.nullable(z.string()) })",
      ),
      fix(
        "add a missing nullable field",
        "sql.type(z.object({ id: z.number() }))`SELECT id, bio FROM person`;",
        "sql.type(z.object({ id: z.number(), bio: z.nullable(z.string()) }))`SELECT id, bio FROM person`;",
        "z.object({ id: z.number(), bio: z.nullable(z.string()) })",
      ),
      fix(
        "correct the value inside z.nullable",
        "sql.type(z.object({ bio: z.nullable(z.number()) }))`SELECT bio FROM person`;",
        "sql.type(z.object({ bio: z.nullable(z.string()) }))`SELECT bio FROM person`;",
        "z.object({ bio: z.nullable(z.string()) })",
      ),
      fix(
        "wrap a JSON key that can be absent in z.optional",
        "sql.type(z.object({ data: z.object({ bio: z.string() }) }))`SELECT JSON_OBJECT('bio': bio ABSENT ON NULL) AS data FROM person`;",
        "sql.type(z.object({ data: z.object({ bio: z.optional(z.string()) }) }))`SELECT JSON_OBJECT('bio': bio ABSENT ON NULL) AS data FROM person`;",
        "z.object({ data: z.object({ bio: z.optional(z.string()) }) })",
      ),
      fix(
        "wrap a zod/mini schema inside a classic object in z.nullable",
        dedent`
          import * as classic from "zod";
          const Bio = z.string().check(z.maxLength(200));
          sql.type(classic.object({ bio: Bio }))\`SELECT bio FROM person\`;
        `,
        dedent`
          import * as classic from "zod";
          const Bio = z.string().check(z.maxLength(200));
          sql.type(classic.object({ bio: classic.nullable(Bio) }))\`SELECT bio FROM person\`;
        `,
        "classic.object({ bio: classic.string().nullable() })",
      ),
    ],
  });
});
