import path from "node:path";
import dedent from "dedent";
import { describe } from "vitest";
import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("Zod schemas of Slonik queries", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-slonik", config: {} }],
    schema: `
      CREATE TYPE mood AS ENUM ('sad', 'ok', 'it''s "fine"');

      CREATE TABLE person (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        bio TEXT,
        mood mood NOT NULL,
        last_mood mood,
        is_active BOOLEAN,
        tags TEXT[] NOT NULL,
        available DATERANGE NOT NULL
      );
    `,
  });

  const toSource = (code: string) =>
    `import { sql } from "slonik"; import { z } from "zod";\n${code}`;

  const accept = (name: string, code: string, overrides?: Record<string, unknown>) => {
    return {
      name: `should accept ${name}`,
      options: withConnection(overrides),
      code: toSource(code),
    };
  };

  const fix = (name: string, code: string, output: string) => ({
    name: `should ${name}`,
    options: withConnection({ enforceType: "fix" }),
    code: toSource(code),
    output: toSource(output),
    errors: [{ messageId: "pluginError" as const }],
  });

  const report = (name: string, code: string, expected: string, overrides = {}) => ({
    name: `should report ${name}`,
    options: withConnection({ enforceType: "fix", ...overrides }),
    code: toSource(code),
    output: null,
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
        "an enum column read as an enum, as literals or as a string",
        dedent`
          sql.type(z.object({ mood: z.enum(["sad", "ok", 'it\'s "fine"']) }))\`SELECT mood FROM person\`;
          sql.type(z.object({ mood: z.union([z.literal("sad"), z.literal("ok"), z.literal('it\'s "fine"')]) }))\`SELECT mood FROM person\`;
          sql.type(z.object({ mood: z.string() }))\`SELECT mood FROM person\`;
        `,
      ),
      accept(
        "nullable enum and boolean columns",
        dedent`
          sql.type(z.object({
            last_mood: z.enum(["sad", "ok", 'it\'s "fine"']).nullable(),
            is_active: z.boolean().nullable(),
          }))\`SELECT last_mood, is_active FROM person\`;
        `,
      ),
      ...[undefined, false, true].map((inferLiterals) => {
        return accept(
          `a literal and its base type when inferLiterals is ${inferLiterals}`,
          dedent`
            sql.type(z.object({ one: z.literal(1), yes: z.literal(true), kind: z.literal("a") }))\`SELECT 1 AS one, true AS yes, 'a' AS kind\`;
            sql.type(z.object({ one: z.number(), yes: z.boolean(), kind: z.string() }))\`SELECT 1 AS one, true AS yes, 'a' AS kind\`;
          `,
          inferLiterals === undefined ? {} : { inferLiterals },
        );
      }),
      accept(
        "schemas that change the value they accept",
        dedent`
          sql.type(z.object({
            id: z.number().transform(String),
            name: z.string().brand<"Name">(),
            bio: z.preprocess((value) => value ?? "", z.string()),
            is_active: z.coerce.boolean(),
          }))\`SELECT id, name, bio, is_active FROM person\`;
        `,
      ),
      accept(
        "readonly arrays and joined objects",
        dedent`
          const Id = z.object({ id: z.number() });
          sql.type(Id.and(z.object({ tags: z.array(z.string()).readonly() })))\`SELECT id, tags FROM person\`;
        `,
      ),
      accept(
        "columns that a schema for unknown keys does not name",
        dedent`
          sql.type(z.looseObject({ id: z.number() }))\`SELECT id, name FROM person\`;
          sql.type(z.object({ id: z.number() }).catchall(z.string()))\`SELECT id, name FROM person\`;
          sql.type(z.record(z.string(), z.unknown()))\`SELECT id, name FROM person\`;
        `,
      ),
      accept(
        "a range column read as an object",
        dedent`
          sql.type(z.object({ available: z.object({ lower: z.string(), upper: z.string() }) }))\`SELECT available FROM person\`;
        `,
      ),
      accept(
        "the schema of a prepared statement",
        dedent`
          sql.prepared("find-person", z.object({ id: z.number() }))\`SELECT id FROM person\`;
        `,
      ),
    ],
    invalid: [],
  });

  ruleTester.run("a fix", rules["check-sql"], {
    valid: [],
    invalid: [
      fix(
        "write an enum with the labels of the column",
        'sql.type(z.object({ mood: z.enum(["sad", "ok"]) }))`SELECT mood FROM person`;',
        `sql.type(z.object({ mood: z.enum(['sad', 'ok', 'it\\'s "fine"']) }))\`SELECT mood FROM person\`;`,
      ),
      fix(
        "replace only the wrong value and keep comments and layout",
        dedent`
          sql.type(
            z.object({
              id: z.string(), // the primary key
              /* shown in lists */
              name: z.string().min(1),
            }).strict(),
          )\`SELECT id, name FROM person\`;
        `,
        dedent`
          sql.type(
            z.object({
              id: z.number(), // the primary key
              /* shown in lists */
              name: z.string().min(1),
            }).strict(),
          )\`SELECT id, name FROM person\`;
        `,
      ),
      fix(
        "add only .nullable() to a field that lacks null",
        dedent`
          const Bio = z.string().max(200);
          sql.type(z.object({ bio: Bio, last_mood: z.string().min(1) }))\`SELECT bio, last_mood FROM person\`;
        `,
        dedent`
          const Bio = z.string().max(200);
          sql.type(z.object({ bio: Bio.nullable(), last_mood: z.string().min(1).nullable() }))\`SELECT bio, last_mood FROM person\`;
        `,
      ),
      fix(
        "add a missing field next to the ones already written",
        dedent`
          const Name = z.string().min(1);
          sql.type(z.object({ name: Name }))\`SELECT id, name FROM person\`;
        `,
        dedent`
          const Name = z.string().min(1);
          sql.type(z.object({ name: Name, id: z.number() }))\`SELECT id, name FROM person\`;
        `,
      ),
      fix(
        "remove several extra fields at once",
        "sql.type(z.object({ id: z.number(), x: z.string(), y: z.string() }))`SELECT id FROM person`;",
        "sql.type(z.object({ id: z.number() }))`SELECT id FROM person`;",
      ),
      fix(
        "fill an empty object",
        "sql.type(z.object({}))`SELECT id, name FROM person`;",
        "sql.type(z.object({ id: z.number(), name: z.string() }))`SELECT id, name FROM person`;",
      ),
      fix(
        "use the name the file gives to zod",
        'import * as zod from "zod"; sql.type(zod.object({ id: zod.string() }))`SELECT id FROM person`;',
        'import * as zod from "zod"; sql.type(zod.object({ id: zod.number() }))`SELECT id FROM person`;',
      ),
      fix(
        "correct the schema of a prepared statement",
        'sql.prepared("find-person", z.object({ id: z.string() }))`SELECT id FROM person`;',
        'sql.prepared("find-person", z.object({ id: z.number() }))`SELECT id FROM person`;',
      ),
      fix(
        "mark a JSON key that can be absent as optional",
        "sql.type(z.object({ data: z.object({ bio: z.string() }) }))`SELECT JSON_OBJECT('bio': bio ABSENT ON NULL) AS data FROM person`;",
        "sql.type(z.object({ data: z.object({ bio: z.string().optional() }) }))`SELECT JSON_OBJECT('bio': bio ABSENT ON NULL) AS data FROM person`;",
      ),
    ],
  });

  ruleTester.run("a report without a fix", rules["check-sql"], {
    valid: [],
    invalid: [
      report(
        "a wrong schema passed by name",
        "const Person = z.object({ id: z.string() }); sql.type(Person)`SELECT id FROM person`;",
        "z.object({ id: z.number() })",
      ),
      report(
        "a wrong schema built from another one",
        "const Id = z.object({ id: z.number() }); sql.type(Id.extend({ name: z.number() }))`SELECT id, name FROM person`;",
        "z.object({ id: z.number(), name: z.string() })",
      ),
      report(
        "a wrong schema with a spread",
        "const id = { id: z.number() }; sql.type(z.object({ ...id, name: z.number() }))`SELECT id, name FROM person`;",
        "z.object({ id: z.number(), name: z.string() })",
      ),
      report(
        "a wrong field that has a check",
        "sql.type(z.object({ id: z.string().min(1) }))`SELECT id FROM person`;",
        "z.object({ id: z.number() })",
      ),
      report(
        "a transform that accepts another type",
        "sql.type(z.object({ id: z.string().transform(Number) }))`SELECT id FROM person`;",
        "z.object({ id: z.number() })",
      ),
      report(
        "a missing field in an object with a comment",
        "sql.type(z.object({ id: z.number() /* the primary key */ }))`SELECT id, name FROM person`;",
        "z.object({ id: z.number(), name: z.string() })",
      ),
      report(
        "a schema written without the zod namespace",
        'import { object, string } from "zod"; sql.type(object({ id: string() }))`SELECT id FROM person`;',
        "z.object({ id: z.number() })",
      ),
      report(
        "unnamed columns of another type than the schema allows",
        "sql.type(z.record(z.string(), z.number()))`SELECT id, name FROM person`;",
        "z.object({ id: z.number(), name: z.string() })",
      ),
      report(
        "a wrong schema declared by its output type",
        "declare const Person: z.ZodType<{ id: string }>; sql.type(Person)`SELECT id FROM person`;",
        "z.object({ id: z.number() })",
      ),
      ...[
        {
          inferLiterals: undefined,
          expected: "z.object({ one: z.number(), kind: z.literal('a') })",
        },
        { inferLiterals: false, expected: "z.object({ one: z.number(), kind: z.string() })" },
        { inferLiterals: true, expected: "z.object({ one: z.literal(1), kind: z.literal('a') })" },
      ].map(({ inferLiterals, expected }) => {
        return report(
          `the type inferLiterals ${inferLiterals} asks for`,
          "const Row = z.object({ one: z.date(), kind: z.date() }); sql.type(Row)`SELECT 1 AS one, 'a' AS kind`;",
          expected,
          inferLiterals === undefined ? {} : { inferLiterals },
        );
      }),
    ],
  });
});
