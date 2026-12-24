import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { PluginTestDriver, type ToSQLResult } from "@ts-safeql/plugin-utils/testing";
import plugin from "../src/index";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import path from "path";
import { rules } from "@ts-safeql/eslint-plugin";

let driver: PluginTestDriver;

beforeAll(() => {
  driver = new PluginTestDriver({
    plugin: plugin.factory({}),
    projectDir: process.cwd(),
  });
});

afterAll(() => driver.teardown());

type Case = {
  name: string;
  extraImports?: string[];
  omitSlonikImport?: boolean;
  input: string;
  output: ToSQLResult;
};

const cases: Case[] = [
  { name: "sql.unsafe", input: "sql.unsafe`SELECT 1`", output: { sql: "SELECT 1" } },
  {
    name: "aliased slonik import",
    extraImports: ['import { sql as slonikSql } from "slonik"'],
    input: "slonikSql.unsafe`SELECT 1`",
    output: { sql: "SELECT 1" },
  },
  { name: "sql.prepared", input: "sql.prepared`SELECT 1`", output: { sql: "SELECT 1" } },
  {
    name: "sql.typeAlias",
    input: 'sql.typeAlias("id")`SELECT 1 AS id`',
    output: { sql: "SELECT 1 AS id" },
  },
  {
    name: "sql.type with zod schema",
    extraImports: ['import { z } from "zod"'],
    input: "sql.type(z.object({ id: z.number() }))`SELECT 1 AS id`",
    output: { sql: "SELECT 1 AS id" },
  },
  {
    name: "sql.fragment (skipped)",
    input: "sql.fragment`WHERE id = 1`",
    output: { skipped: true },
  },
  {
    name: "non-slonik sql tag is ignored",
    omitSlonikImport: true,
    input: "const sql = { unsafe: String.raw }; sql.unsafe`TOTAL GARBAGE`",
    output: { skipped: true },
  },
  {
    name: "sql.identifier (multi)",
    input: 'sql.unsafe`SELECT * FROM ${sql.identifier(["public", "users"])}`',
    output: { sql: 'SELECT * FROM "public"."users"' },
  },
  {
    name: "sql.identifier (single)",
    input: 'sql.unsafe`SELECT * FROM ${sql.identifier(["users"])}`',
    output: { sql: 'SELECT * FROM "users"' },
  },
  {
    name: "sql.identifier escapes embedded quotes",
    input: 'sql.unsafe`SELECT * FROM ${sql.identifier(["foo\\"bar"])}`',
    output: { sql: 'SELECT * FROM "foo""bar"' },
  },
  {
    name: "sql.identifier with dynamic segment → query skipped",
    input: `const schema = "public"; sql.unsafe\`SELECT * FROM \${sql.identifier([schema, "users"])}\``,
    output: { sql: "SELECT * FROM /* skipped */" },
  },
  {
    name: "sql.json → ::json",
    input: "sql.unsafe`SELECT ${sql.json({ a: 1 })}`",
    output: { sql: "SELECT $N::json" },
  },
  {
    name: "sql.jsonb → ::jsonb",
    input: "sql.unsafe`SELECT ${sql.jsonb({ a: 1 })}`",
    output: { sql: "SELECT $N::jsonb" },
  },
  {
    name: "non-slonik helper methods are not translated",
    input: `const helper = { jsonb(value: string) { return value; } }; sql.unsafe\`SELECT \${helper.jsonb("x")}\``,
    output: { sql: "SELECT $1" },
  },
  {
    name: "sql.binary → ::bytea",
    input: 'const buf = Buffer.from("x"); sql.unsafe`SELECT ${sql.binary(buf)}`',
    output: { sql: "SELECT $N::bytea" },
  },
  {
    name: "sql.date → ::date",
    input: "sql.unsafe`SELECT ${sql.date(new Date())}`",
    output: { sql: "SELECT $N::date" },
  },
  {
    name: "sql.timestamp → ::timestamptz",
    input: "sql.unsafe`SELECT ${sql.timestamp(new Date())}`",
    output: { sql: "SELECT $N::timestamptz" },
  },
  {
    name: "sql.interval → ::interval",
    input: "sql.unsafe`SELECT ${sql.interval({ hours: 1 })}`",
    output: { sql: "SELECT $N::interval" },
  },
  {
    name: "sql.uuid → ::uuid",
    input: 'sql.unsafe`SELECT ${sql.uuid("a0ee-...")}`',
    output: { sql: "SELECT $N::uuid" },
  },
  {
    name: "sql.array (string type) → ::type[]",
    input: 'sql.unsafe`SELECT ${sql.array([1, 2, 3], "int4")}`',
    output: { sql: "SELECT $N::int4[]" },
  },
  {
    name: "sql.array (fragment type) → untyped $N",
    input: "sql.unsafe`SELECT ${sql.array([1, 2, 3], sql.fragment`int[]`)}`",
    output: { sql: "SELECT $N" },
  },
  {
    name: "sql.array (non-string literal type) → query skipped",
    input: "sql.unsafe`SELECT ${sql.array([1, 2, 3], 42)}`",
    output: { sql: "SELECT /* skipped */" },
  },
  {
    name: "fragment variable → inline SQL",
    input: "const where = sql.fragment`WHERE id = 1`; sql.unsafe`SELECT * FROM t ${where}`",
    output: { sql: "SELECT * FROM t WHERE id = 1" },
  },
  {
    name: "nested fragment → inline SQL",
    input: `const cond = sql.fragment\`id = 1\`; const where = sql.fragment\`WHERE \${cond}\`; sql.unsafe\`SELECT * FROM t \${where}\``,
    output: { sql: "SELECT * FROM t WHERE id = 1" },
  },
  {
    name: "reused fragment in same template → inline SQL twice",
    input: `const cond = sql.fragment\`id = 1\`; const where = sql.fragment\`WHERE \${cond} OR \${cond}\`; sql.unsafe\`SELECT * FROM t \${where}\``,
    output: { sql: "SELECT * FROM t WHERE id = 1 OR id = 1" },
  },
  {
    name: "fragment variable from parent block scope → inline SQL",
    input: `function query() { const where = sql.fragment\`WHERE id = 1\`; if (true) return sql.unsafe\`SELECT * FROM t \${where}\`; throw new Error('unreachable'); }`,
    output: { sql: "SELECT * FROM t WHERE id = 1" },
  },
  {
    name: "destructured fragment variable → inline SQL",
    input: `const { where } = { where: sql.fragment\`WHERE id = 1\` }; sql.unsafe\`SELECT * FROM t \${where}\``,
    output: { sql: "SELECT * FROM t WHERE id = 1" },
  },
  {
    name: "fragment alias cycle falls back to placeholder",
    input: "const a: any = b; const b: any = a; sql.unsafe`SELECT ${a}`",
    output: { sql: "SELECT $1" },
  },
  {
    name: "sql.unnest → unnest($N::type[], ...)",
    input: 'sql.unsafe`SELECT * FROM ${sql.unnest([[1, "a"]], ["int4", "text"])}`',
    output: { sql: "SELECT * FROM unnest($N::int4[], $N::text[])" },
  },
  {
    name: "sql.unnest with dynamic type segment → query skipped",
    input: `const textType = "text"; sql.unsafe\`SELECT * FROM \${sql.unnest([[1, "a"]], ["int4", textType])}\``,
    output: { sql: "SELECT * FROM /* skipped */" },
  },
  {
    name: "sql.literalValue → embed as quoted literal",
    input: 'sql.unsafe`SELECT ${sql.literalValue("foo")}`',
    output: { sql: "SELECT 'foo'" },
  },
  {
    name: "sql.literalValue with quotes → escape embedded quotes",
    input: `sql.unsafe\`SELECT \${sql.literalValue("foo'bar")}\``,
    output: { sql: "SELECT 'foo''bar'" },
  },
  {
    name: "sql.literalValue dynamic input → query skipped",
    input: 'const value = "foo"; sql.unsafe`SELECT ${sql.literalValue(value)}`',
    output: { sql: "SELECT /* skipped */" },
  },
  {
    name: "fragment identifier with dynamic segment → query skipped",
    input: `const schema = "public"; const from = sql.fragment\`FROM \${sql.identifier([schema, "users"])}\`; sql.unsafe\`SELECT * \${from}\``,
    output: { sql: "SELECT * /* skipped */" },
  },
  {
    name: "sql.join → query skipped",
    input: "sql.unsafe`SELECT ${sql.join([1, 2], sql.fragment`, `)}`",
    output: { sql: "SELECT /* skipped */" },
  },
  {
    name: "sql.identifier with a template literal",
    input: "sql.unsafe`SELECT * FROM ${sql.identifier([`users`])}`",
    output: { sql: 'SELECT * FROM "users"' },
  },
  {
    name: "a token whose variable is assigned again → query skipped",
    input: "let token: unknown = sql.json({}); token = sql.jsonb({}); sql.unsafe`SELECT ${token}`",
    output: { sql: "SELECT /* skipped */" },
  },
  {
    name: "plain variable (default $N)",
    input: "const x = 42; sql.unsafe`SELECT ${x}`",
    output: { sql: "SELECT $1" },
  },
  {
    name: "multiple translated expressions",
    input: "sql.unsafe`SELECT ${sql.json({ a: 1 })}, ${sql.json({ b: 2 })}`",
    output: { sql: "SELECT $N::json, $N::json" },
  },
];

describe("slonik plugin", () => {
  for (const c of cases) {
    it(c.name, () => {
      // ARRANGE
      const imports = c.omitSlonikImport
        ? []
        : ['import { sql } from "slonik"', ...(c.extraImports ?? [])];

      const source = imports.length > 0 ? `${imports.join("; ")}; ${c.input}` : c.input;

      // ACT
      const result = driver.toSQL(source);

      // ASSERT
      if ("skipped" in c.output) {
        expect(result).toEqual({ skipped: true });
      } else if ("sql" in c.output && c.output.sql.includes("/* skipped */")) {
        expect(result).toMatchObject({ sql: expect.stringContaining("/* skipped */") });
      } else {
        expect(result).toEqual(c.output);
      }
    });
  }
});

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("slonik integration", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-slonik", config: {} }],
    schema: `
      CREATE TYPE mood AS ENUM ('sad', 'happy');
      CREATE TABLE person (
        id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        name TEXT NOT NULL,
        bio TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `,
  });

  const toSlonikSource = (code: string) => `import { sql } from "slonik"; ${code}`;

  const toSlonikZodSource = (code: string) => {
    return `import { sql } from "slonik"; import { z } from "zod"; ${code}`;
  };

  ruleTester.run("sql.unsafe", rules["check-sql"], {
    valid: [
      {
        name: "valid query",
        options: withConnection(),
        code: toSlonikSource("sql.unsafe`SELECT 1 AS id`"),
      },
      {
        name: "with type annotation",
        options: withConnection(),
        code: toSlonikSource("sql.unsafe<{ id: number }>`SELECT 1 AS id`"),
      },
    ],
    invalid: [
      {
        name: "invalid column",
        options: withConnection(),
        code: toSlonikSource("sql.unsafe`SELECT nonexistent FROM person`"),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "invalid table",
        options: withConnection(),
        code: toSlonikSource("sql.unsafe`SELECT 1 FROM nonexistent`"),
        errors: [{ messageId: "invalidQuery" }],
      },
    ],
  });

  ruleTester.run("sql.typeAlias", rules["check-sql"], {
    valid: [
      {
        name: "valid query, no type annotation needed",
        options: withConnection(),
        code: toSlonikSource('sql.typeAlias("id")`SELECT id FROM person`'),
      },
    ],
    invalid: [
      {
        name: "invalid column still caught",
        options: withConnection(),
        code: toSlonikSource('sql.typeAlias("id")`SELECT nonexistent FROM person`'),
        errors: [{ messageId: "invalidQuery" }],
      },
    ],
  });

  ruleTester.run("sql.fragment", rules["check-sql"], {
    valid: [
      {
        name: "standalone — not linted",
        options: withConnection(),
        code: toSlonikSource("sql.fragment`WHERE id = 1`"),
      },
      {
        name: "invalid SQL inside fragment — not validated",
        options: withConnection(),
        code: toSlonikSource("sql.fragment`TOTAL GARBAGE`"),
      },
    ],
    invalid: [],
  });

  ruleTester.run("sql.type — inline schema", rules["check-sql"], {
    valid: [
      {
        name: "correct schema",
        options: withConnection(),
        code: toSlonikZodSource(
          "sql.type(z.object({ id: z.number(), name: z.string() }))`SELECT id, name FROM person`",
        ),
      },
      {
        name: "nullable column",
        options: withConnection(),
        code: toSlonikZodSource(
          "sql.type(z.object({ bio: z.string().nullable() }))`SELECT bio FROM person`",
        ),
      },
    ],
    invalid: [
      {
        name: "wrong field type → suggestion by default",
        options: withConnection(),
        code: toSlonikZodSource(
          "sql.type(z.object({ id: z.string(), name: z.string() }))`SELECT id, name FROM person`",
        ),
        errors: [
          {
            messageId: "pluginError",
            suggestions: [
              {
                messageId: "pluginSuggestion",
                output: toSlonikZodSource(
                  "sql.type(z.object({ id: z.number(), name: z.string() }))`SELECT id, name FROM person`",
                ),
              },
            ],
          },
        ],
      },
      {
        name: "missing field → suggestion by default",
        options: withConnection(),
        code: toSlonikZodSource(
          "sql.type(z.object({ id: z.number() }))`SELECT id, name FROM person`",
        ),
        errors: [
          {
            messageId: "pluginError",
            suggestions: [
              {
                messageId: "pluginSuggestion",
                output: toSlonikZodSource(
                  "sql.type(z.object({ id: z.number(), name: z.string() }))`SELECT id, name FROM person`",
                ),
              },
            ],
          },
        ],
      },
      {
        name: "extra field → suggestion by default",
        options: withConnection(),
        code: toSlonikZodSource(
          "sql.type(z.object({ id: z.number(), name: z.string(), age: z.number() }))`SELECT id, name FROM person`",
        ),
        errors: [
          {
            messageId: "pluginError",
            suggestions: [
              {
                messageId: "pluginSuggestion",
                output: toSlonikZodSource(
                  "sql.type(z.object({ id: z.number(), name: z.string() }))`SELECT id, name FROM person`",
                ),
              },
            ],
          },
        ],
      },
      {
        name: "nullable mismatch → suggestion by default",
        options: withConnection(),
        code: toSlonikZodSource("sql.type(z.object({ bio: z.string() }))`SELECT bio FROM person`"),
        errors: [
          {
            messageId: "pluginError",
            suggestions: [
              {
                messageId: "pluginSuggestion",
                output: toSlonikZodSource(
                  "sql.type(z.object({ bio: z.string().nullable() }))`SELECT bio FROM person`",
                ),
              },
            ],
          },
        ],
      },
      {
        name: "wrong field type → auto-fix when enforceType is fix",
        options: withConnection({ enforceType: "fix" }),
        code: toSlonikZodSource(
          "sql.type(z.object({ id: z.string(), name: z.string() }))`SELECT id, name FROM person`",
        ),
        output: toSlonikZodSource(
          "sql.type(z.object({ id: z.number(), name: z.string() }))`SELECT id, name FROM person`",
        ),
        errors: [{ messageId: "pluginError" }],
      },
    ],
  });

  ruleTester.run("sql.type — values Slonik reads in its own way", rules["check-sql"], {
    valid: [
      {
        name: "numbers",
        options: withConnection(),
        code: toSlonikZodSource(
          "sql.type(z.object({ n: z.bigint(), avg: z.number() }))`SELECT count(*) AS n, 1.5::numeric AS avg`",
        ),
      },
      {
        name: "dates, times and intervals",
        options: withConnection(),
        code: toSlonikZodSource(
          "sql.type(z.object({ d: z.string(), t: z.number(), tz: z.number(), span: z.number() }))`SELECT date '2020-01-01' AS d, timestamp '2020-01-01' AS t, timestamptz '2020-01-01' AS tz, interval '1 day' AS span`",
        ),
      },
      {
        name: "uuid, json and geometric values",
        options: withConnection(),
        code: toSlonikZodSource(
          "sql.type(z.object({ id: z.string(), data: z.object({ a: z.number() }), p: z.object({ x: z.number(), y: z.number() }) }))`SELECT gen_random_uuid() AS id, '{\"a\":1}'::jsonb AS data, point(1, 2) AS p`",
        ),
      },
      {
        name: "arrays",
        options: withConnection(),
        code: toSlonikZodSource(
          "sql.type(z.object({ ids: z.array(z.bigint()), days: z.array(z.string()) }))`SELECT ARRAY[1::int8] AS ids, ARRAY[date '2020-01-01'] AS days`",
        ),
      },
      {
        name: "helpers whose value cannot be null",
        options: withConnection(),
        code: toSlonikZodSource(
          "sql.type(z.object({ d: z.string(), ids: z.array(z.number()) }))`SELECT ${sql.date(new Date())} AS d, ${sql.array([1], 'int4')} AS ids`",
        ),
      },
    ],
    invalid: [
      {
        name: "a count read as a string",
        options: withConnection({ enforceType: "fix" }),
        code: toSlonikZodSource("sql.type(z.object({ n: z.string() }))`SELECT count(*) AS n`"),
        output: toSlonikZodSource("sql.type(z.object({ n: z.bigint() }))`SELECT count(*) AS n`"),
        errors: [{ messageId: "pluginError" }],
      },
      {
        name: "should report an array of an enum read as an array",
        options: withConnection({ enforceType: "fix" }),
        code: toSlonikZodSource(
          "sql.type(z.object({ moods: z.array(z.enum(['sad', 'happy'])) }))`SELECT ARRAY['sad'::mood] AS moods`",
        ),
        output: toSlonikZodSource(
          "sql.type(z.object({ moods: z.string() }))`SELECT ARRAY['sad'::mood] AS moods`",
        ),
        errors: [
          {
            messageId: "pluginError",
            data: {
              error:
                "Zod schema does not match query result.\n\tExpected: z.object({ moods: z.string() })",
            },
          },
        ],
      },
    ],
  });

  ruleTester.run("sql.type — referenced schema variable", rules["check-sql"], {
    valid: [
      {
        name: "schema defined as const",
        options: withConnection(),
        code: toSlonikZodSource(
          "const PersonRow = z.object({ id: z.number(), name: z.string() }); sql.type(PersonRow)`SELECT id, name FROM person`",
        ),
      },
    ],
    invalid: [],
  });

  ruleTester.run("expression helpers", rules["check-sql"], {
    valid: [
      {
        name: "sql.json → json parameter",
        options: withConnection(),
        code: toSlonikSource("sql.unsafe`SELECT ${sql.json({ a: 1 })}`"),
      },
      {
        name: "sql.jsonb → jsonb parameter",
        options: withConnection(),
        code: toSlonikSource("sql.unsafe`SELECT ${sql.jsonb([1, 2, 3])}`"),
      },
      {
        name: "sql.binary → bytea parameter",
        options: withConnection(),
        code: toSlonikSource('const buf = Buffer.from("x"); sql.unsafe`SELECT ${sql.binary(buf)}`'),
      },
      {
        name: "sql.date → date parameter",
        options: withConnection(),
        code: toSlonikSource("sql.unsafe`SELECT ${sql.date(new Date())}`"),
      },
      {
        name: "sql.timestamp → timestamptz parameter",
        options: withConnection(),
        code: toSlonikSource("sql.unsafe`SELECT ${sql.timestamp(new Date())}`"),
      },
      {
        name: "sql.interval → interval parameter",
        options: withConnection(),
        code: toSlonikSource("sql.unsafe`SELECT ${sql.interval({ days: 3 })}`"),
      },
      {
        name: "sql.uuid → uuid parameter",
        options: withConnection(),
        code: toSlonikSource(
          'sql.unsafe`SELECT ${sql.uuid("00000000-0000-0000-0000-000000000000")}`',
        ),
      },
      {
        name: "sql.array → typed array parameter",
        options: withConnection(),
        code: toSlonikSource('sql.unsafe`SELECT ${sql.array([1, 2, 3], "int4")}`'),
      },
      {
        name: "sql.array in ANY() pattern",
        options: withConnection(),
        code: toSlonikSource(
          'sql.unsafe`SELECT id FROM person WHERE id = ANY(${sql.array([1, 2, 3], "int4")})`',
        ),
      },
      {
        name: "sql.identifier — single name",
        options: withConnection(),
        code: toSlonikSource('sql.unsafe`SELECT id, name FROM ${sql.identifier(["person"])}`'),
      },
      {
        name: "sql.identifier — schema-qualified",
        options: withConnection(),
        code: toSlonikSource(
          'sql.unsafe`SELECT typname::text FROM ${sql.identifier(["pg_catalog", "pg_type"])} LIMIT 1`',
        ),
      },
      {
        name: "plain variable → default $N parameter",
        options: withConnection(),
        code: toSlonikSource("const x = 42; sql.unsafe`SELECT id FROM person WHERE id = ${x}`"),
      },
      {
        name: "multiple expressions in one query",
        options: withConnection(),
        code: toSlonikSource(
          "sql.unsafe`SELECT ${sql.json({ a: 1 })} AS a, ${sql.json({ b: 2 })} AS b`",
        ),
      },
      {
        name: "sql.json held in a variable → json parameter",
        options: withConnection(),
        code: toSlonikSource("const payload = sql.json({ a: 1 }); sql.unsafe`SELECT ${payload}`"),
      },
    ],
    invalid: [],
  });

  ruleTester.run("fragment embedding", rules["check-sql"], {
    valid: [
      {
        name: "fragment variable → inline SQL",
        options: withConnection(),
        code: toSlonikSource(
          "const where = sql.fragment`WHERE id = 1`; sql.unsafe`SELECT * FROM person ${where}`",
        ),
      },
      {
        name: "nested fragments → inline SQL",
        options: withConnection(),
        code: toSlonikSource(
          "const cond = sql.fragment`id = 1`; const where = sql.fragment`WHERE ${cond}`; sql.unsafe`SELECT * FROM person ${where}`",
        ),
      },
      {
        name: "reused fragment in same template → inline SQL twice",
        options: withConnection(),
        code: toSlonikSource(
          "const cond = sql.fragment`id = 1`; const where = sql.fragment`WHERE ${cond} OR ${cond}`; sql.unsafe`SELECT * FROM person ${where}`",
        ),
      },
      {
        name: "fragment from parent block scope → inline SQL",
        options: withConnection(),
        code: toSlonikSource(
          "function query() { const where = sql.fragment`WHERE id = 1`; if (true) return sql.unsafe`SELECT * FROM person ${where}`; throw new Error('unreachable'); }",
        ),
      },
      {
        name: "fragment imported from another file → inline SQL",
        options: withConnection(),
        code: toSlonikSource(
          'import { where } from "./fragments"; sql.unsafe`SELECT * FROM person ${where}`',
        ),
      },
    ],
    invalid: [
      {
        name: "fragment with invalid SQL is caught",
        options: withConnection(),
        code: toSlonikSource(
          "const where = sql.fragment`WHERE nonexistent = 1`; sql.unsafe`SELECT * FROM person ${where}`",
        ),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "fragment imported from another file with invalid SQL is caught",
        options: withConnection(),
        code: toSlonikSource(
          'import { invalidWhere } from "./fragments"; sql.unsafe`SELECT * FROM person ${invalidWhere}`',
        ),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "fragment holding a typed token is inlined and checked",
        options: withConnection(),
        code: toSlonikSource(
          "const where = sql.fragment`WHERE nonexistent = ${sql.json({ a: 1 })}`; sql.unsafe`SELECT * FROM person ${where}`",
        ),
        errors: [{ messageId: "invalidQuery" }],
      },
    ],
  });

  ruleTester.run("sql.unnest type extraction", rules["check-sql"], {
    valid: [
      {
        name: "sql.unnest with string type names",
        options: withConnection(),
        code: toSlonikSource(
          'sql.unsafe`SELECT bar, baz FROM ${sql.unnest([[1, "foo"], [2, "bar"]], ["int4", "text"])} AS foo(bar, baz)`',
        ),
      },
    ],
    invalid: [],
  });

  ruleTester.run("sql.literalValue embedding", rules["check-sql"], {
    valid: [
      {
        name: "sql.literalValue → embed as quoted literal",
        options: withConnection(),
        code: toSlonikSource('sql.unsafe`SELECT ${sql.literalValue("foo")}`'),
      },
    ],
    invalid: [],
  });

  ruleTester.run("queries with unbuildable helpers are skipped", rules["check-sql"], {
    valid: [
      {
        name: "dynamic identifier segment",
        options: withConnection(),
        code: toSlonikSource(
          'const schema = "public"; sql.unsafe`SELE2CT * FROM ${sql.identifier([schema, "person"])}`',
        ),
      },
      {
        name: "sql.join — comma separated",
        options: withConnection(),
        code: toSlonikSource("sql.unsafe`SELECT ${sql.join([1, 2, 3], sql.fragment`, `)}`"),
      },
      {
        name: "sql.join — boolean expression",
        options: withConnection(),
        code: toSlonikSource("sql.unsafe`SELECT ${sql.join([1, 2], sql.fragment` AND `)}`"),
      },
    ],
    invalid: [],
  });
});
