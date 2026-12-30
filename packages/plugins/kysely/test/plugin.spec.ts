import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PluginTestDriver, type ToSQLResult } from "@ts-safeql/plugin-utils/testing";
import plugin from "../src/index";
import { TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import path from "path";
import { rules } from "@ts-safeql/eslint-plugin";
import type { PluginDescriptor } from "@ts-safeql/plugin-utils";
import dedent from "dedent";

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
  source: string;
  output: ToSQLResult;
};

const targetCases: Case[] = [
  {
    name: "bare sql tag is validated",
    source: toKyselySource("sql`select 1`"),
    output: { sql: "select 1" },
  },
  {
    name: "typed sql tag is validated",
    source: toKyselySource("sql<{ id: number }>`select 1 as id`"),
    output: { sql: "select 1 as id" },
  },
  {
    name: "executed sql tag is validated",
    source: toKyselySource("sql`select 1`.execute(db)"),
    output: { sql: "select 1" },
  },
  {
    name: "compiled sql tag is validated",
    source: toKyselySource("sql`select 1`.compile(db)"),
    output: { sql: "select 1" },
  },
  {
    name: "a sql tag NOT imported from kysely is ignored",
    source: "const sql = (s: TemplateStringsArray) => s; sql`select 1`",
    output: { skipped: true },
  },
  {
    name: ".as() selection fragment is skipped",
    source: toKyselySource("db.selectFrom('person').select(sql<string>`first_name`.as('n'))"),
    output: { skipped: true },
  },
  {
    name: ".as() marks a selection fragment even when held on its own",
    source: toKyselySource("const n = sql<string>`first_name`.as('n')"),
    output: { skipped: true },
  },
  {
    name: ".toOperationNode() marks a fragment even when held on its own",
    source: toKyselySource("const n = sql<string>`first_name`.toOperationNode()"),
    output: { skipped: true },
  },
  {
    name: "sql tag passed as a call argument (builder fragment) is skipped",
    source: toKyselySource("declare function take(x: unknown): void; take(sql`now()`)"),
    output: { skipped: true },
  },
  {
    name: "sql tag passed as a call argument through an optional chain is skipped",
    source: toKyselySource("declare const q: any; q.where(sql`id = 1`?.$castTo())"),
    output: { skipped: true },
  },
  {
    name: "nested fragment inside another sql template is skipped on its own",
    source: toKyselySource("sql`select * from person where ${sql`id = ${1}`}`"),
    output: { sql: "select * from person where id = $N" },
  },
];

const expressionCases: Case[] = [
  {
    name: "plain interpolation -> positional param",
    source: toKyselySource("const id = 123; sql`select * from person where id = ${id}`"),
    output: { sql: "select * from person where id = $1" },
  },
  {
    name: "sql.val -> positional param",
    source: toKyselySource("sql`select ${sql.val(42)} as answer`"),
    output: { sql: "select $N as answer" },
  },
  {
    name: "sql.ref -> quoted identifier",
    source: toKyselySource("sql`select ${sql.ref('first_name')} from person`"),
    output: { sql: 'select "first_name" from person' },
  },
  {
    name: "sql.ref dotted -> qualified quoted identifier",
    source: toKyselySource("sql`select ${sql.ref('person.first_name')} from person`"),
    output: { sql: 'select "person"."first_name" from person' },
  },
  {
    name: "sql.ref with resolvable const -> quoted identifier",
    source: toKyselySource("const col = 'first_name'; sql`select ${sql.ref(col)} from person`"),
    output: { sql: 'select "first_name" from person' },
  },
  {
    name: "sql.ref with dynamic value -> skip query",
    source: toKyselySource("declare const col: string; sql`select ${sql.ref(col)} from person`"),
    output: { sql: "select /* skipped */ from person" },
  },
  {
    name: "sql.id -> dot-joined quoted identifiers",
    source: toKyselySource(
      "sql`create index ${sql.id('person', 'name_idx')} on person`.execute(db)",
    ),
    output: { sql: 'create index "person"."name_idx" on person' },
  },
  {
    name: "sql.table -> quoted table",
    source: toKyselySource("sql`select name from ${sql.table('person')}`"),
    output: { sql: 'select name from "person"' },
  },
  {
    name: "sql.table schema-qualified -> qualified quoted table",
    source: toKyselySource("sql`select name from ${sql.table('public.person')}`"),
    output: { sql: 'select name from "public"."person"' },
  },
  {
    name: "sql.lit string -> embedded literal",
    source: toKyselySource("sql`select * from person where status = ${sql.lit('active')}`"),
    output: { sql: "select * from person where status = 'active'" },
  },
  {
    name: "sql.lit number -> embedded literal",
    source: toKyselySource("sql`select ${sql.lit(42)}`"),
    output: { sql: "select 42" },
  },
  {
    name: "sql.raw static -> inlined",
    source: toKyselySource("sql`select * from person where ${sql.raw('age > 18')}`"),
    output: { sql: "select * from person where age > 18" },
  },
  {
    name: "sql.raw dynamic -> skip query",
    source: toKyselySource(
      "declare const cond: string; sql`select * from person where ${sql.raw(cond)}`",
    ),
    output: { sql: "select * from person where /* skipped */" },
  },
  {
    name: "a helper named by a variable -> skip query",
    source: toKyselySource('const raw = "ref"; sql`select ${sql[raw]("person.id")} from person`'),
    output: { sql: "select /* skipped */ from person" },
  },
  {
    name: "sql.join static array -> expanded params",
    source: toKyselySource("sql`select * from person where id in (${sql.join([1, 2, 3])})`"),
    output: { sql: "select * from person where id in ($N, $N, $N)" },
  },
  {
    name: "sql.join with fragment separator",
    source: toKyselySource("sql`select ${sql.join(['a', 'b'], sql` AND `)}`"),
    output: { sql: "select $N AND $N" },
  },
  {
    name: "sql.join with a separator held in a variable -> skip query rather than guess",
    source: toKyselySource("const sep = sql` AND `; sql`select ${sql.join([1, 2], sep)}`"),
    output: { sql: "select /* skipped */" },
  },
  {
    name: "a fragment that interpolates itself -> positional param",
    source: toKyselySource("const cond: any = sql`id = ${cond}`; sql`select ${cond}`"),
    output: { sql: "select id = $N" },
  },
  {
    name: "a fragment that joins itself -> positional param",
    source: toKyselySource(
      "const cond: any = sql`${sql.join([sql`id = ${cond}`])}`; sql`select ${cond}`",
    ),
    output: { sql: "select id = $N" },
  },
  {
    name: "nested sql fragment is spliced in",
    source: toKyselySource(
      "const cond = sql`age > ${18}`; sql`select * from person where ${cond}`",
    ),
    output: { sql: "select * from person where age > $N" },
  },
];

describe("kysely plugin — onTarget", () => {
  for (const c of targetCases) {
    it(c.name, () => {
      // ACT
      const result = driver.toSQL(c.source);

      // ASSERT
      expect(result).toEqual(c.output);
    });
  }
});

describe("kysely plugin — onExpression", () => {
  for (const c of expressionCases) {
    it(c.name, () => {
      // ACT
      const result = driver.toSQL(c.source);

      // ASSERT
      expect(result).toEqual(c.output);
    });
  }
});

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

const kyselyPlugin = {
  package: "@ts-safeql/plugin-kysely",
  config: {},
} satisfies PluginDescriptor;

describe("kysely integration: sql tag", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [kyselyPlugin],
    schema: `
      CREATE TABLE person (
        id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        first_name TEXT NOT NULL,
        name TEXT NOT NULL,
        bio TEXT
      );
    `,
  });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "correct row type",
        options: withConnection(),
        code: toKyselySource("sql<{ id: number; name: string }>`SELECT id, name FROM person`"),
      },
      {
        name: "nullable column",
        options: withConnection(),
        code: toKyselySource("sql<{ bio: string | null }>`SELECT bio FROM person`"),
      },
      {
        name: "executed query",
        options: withConnection(),
        code: toKyselySource("sql<{ id: number }>`SELECT id FROM person`.execute(db)"),
      },
      {
        name: "CamelCasePlugin users map snake_case columns via a camel fieldTransform target",
        options: withConnection({ targets: [{ tag: "sql", fieldTransform: "camel" }] }),
        code: toKyselySource("sql<{ firstName: string }>`SELECT first_name FROM person`"),
      },
    ],
    invalid: [
      {
        name: "nonexistent column",
        options: withConnection(),
        code: toKyselySource("sql<{ id: number }>`SELECT nonexistent FROM person`"),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "wrong column type",
        options: withConnection(),
        code: toKyselySource("sql<{ id: string }>`SELECT id FROM person`"),
        output: toKyselySource("sql<{ id: number }>`SELECT id FROM person`"),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "unknown column in an insert squiggles the column, not the relation",
        options: withConnection(),
        code: toKyselySource("sql`INSERT INTO person (nope) VALUES ('x')`"),
        errors: [{ messageId: "invalidQuery", line: 1, column: 94, endLine: 1, endColumn: 98 }],
      },
    ],
  });
});

describe("kysely integration: types the driver parses", () => {
  const schema = dedent`
    CREATE EXTENSION IF NOT EXISTS citext;
    CREATE TYPE mood AS ENUM ('sad', 'happy');
    CREATE TABLE place (spot POINT NOT NULL, area CIRCLE NOT NULL, stay INTERVAL);
    CREATE TABLE review (moods mood[] NOT NULL, scores NUMERIC[] NOT NULL, tags CITEXT[] NOT NULL);
    CREATE TABLE setting (value JSONB, raw JSON);
  `;

  const withConnection = usePluginTestDatabase({ plugins: [kyselyPlugin], schema });
  const pgRuleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture-pg"));

  pgRuleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "a project that creates PostgresDialect in another file gets the objects pg returns",
        options: withConnection(),
        code: toKyselySource(
          "type Circle = { x: number; y: number; radius: number }; sql<{ spot: { x: number; y: number }; area: Circle }>`SELECT spot, area FROM place`",
        ),
      },
      {
        name: "an interval has the type pg returns",
        options: withConnection(),
        code: toKyselySource(
          "sql<{ stay: { years?: number; months?: number; days?: number; hours?: number; minutes?: number; seconds?: number; milliseconds?: number } | null }>`SELECT stay FROM place`",
        ),
      },
      {
        name: "a type set in the connection wins over the driver's type",
        options: withConnection({ overrides: { types: { point: "string" } } }),
        code: toKyselySource("sql<{ spot: string }>`SELECT spot FROM place`"),
      },
      {
        name: "a string is still sent as text",
        options: withConnection(),
        code: toKyselySource(
          "declare const days: string; sql<{ days: string }>`SELECT upper(${days}) AS days FROM place`",
        ),
      },
      {
        name: "should accept a string for a json and a jsonb column",
        options: withConnection(),
        code: toKyselySource(
          "declare const value: object; const text = JSON.stringify(value); sql`INSERT INTO setting (value, raw) VALUES (${text}, ${text})`",
        ),
      },
      {
        name: "should type an array of an enum as the string pg returns",
        options: withConnection(),
        code: toKyselySource("sql<{ moods: string }>`SELECT moods FROM review`"),
      },
      {
        name: "should type an array pg does not parse as the string it returns",
        options: withConnection(),
        code: toKyselySource(
          "sql<{ names: string; stays: string }>`SELECT ARRAY['a'::name] AS names, ARRAY[daterange('2026-01-01', NULL)] AS stays`",
        ),
      },
      {
        name: "should keep an array pg does not parse as a list inside JSON",
        options: withConnection(),
        code: toKyselySource(
          "sql<{ row: { tags: string[] } }>`SELECT json_build_object('tags', tags) AS row FROM review`",
        ),
      },
      {
        name: "should accept a list of strings for a list of numerics, which pg reads as numbers",
        options: withConnection(),
        code: toKyselySource(
          "declare const scores: string[]; sql<{ scores: number[] }>`SELECT scores FROM review WHERE 1.5 = ANY(${scores})`",
        ),
      },
      {
        name: "should accept a list of lists of strings",
        options: withConnection(),
        code: toKyselySource(
          "declare const rows: string[][]; sql<{ name: string }>`SELECT name FROM unnest(${rows}::text[]) AS name`",
        ),
      },
      {
        name: "should keep an array of an enum inside JSON as the labels it holds",
        options: withConnection(),
        code: toKyselySource(
          "sql<{ review: { moods: ('sad' | 'happy')[] } }>`SELECT json_build_object('moods', moods) AS review FROM review`",
        ),
      },
      {
        name: "should let an array type set in the connection win over the driver's type",
        options: withConnection({
          overrides: { types: { _mood: "Mood[]", _numeric: "string[]" } },
        }),
        code: toKyselySource(
          "type Mood = 'sad' | 'happy'; sql<{ moods: Mood[]; scores: string[] }>`SELECT moods, scores FROM review`",
        ),
      },
    ],
    invalid: [
      {
        name: "should report a single string where a query needs an array pg does not parse",
        options: withConnection(),
        code: toKyselySource(
          "declare const tag: string; sql<{ tags: string }>`SELECT tags FROM review WHERE 'a'::citext = ANY(${tag})`",
        ),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "a point is not a string",
        options: withConnection(),
        code: toKyselySource("sql<{ spot: string }>`SELECT spot FROM place`"),
        output: toKyselySource("sql<{ spot: { x: number; y: number } }>`SELECT spot FROM place`"),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "should report a numeric array typed as strings",
        options: withConnection(),
        code: toKyselySource("sql<{ scores: string[] }>`SELECT scores FROM review`"),
        output: toKyselySource("sql<{ scores: number[] }>`SELECT scores FROM review`"),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
    ],
  });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "should keep an array of an enum as its labels without a known dialect",
        options: withConnection(),
        code: toKyselySource("sql<{ moods: ('sad' | 'happy')[] }>`SELECT moods FROM review`"),
      },
      {
        name: "a project without PostgresDialect gets the text PostgreSQL sends",
        options: withConnection(),
        code: toKyselySource("sql<{ spot: string }>`SELECT spot FROM place`"),
      },
    ],
    invalid: [],
  });
});

describe("kysely integration: migrations", () => {
  const provisioner = new TestDatabaseProvisioner();
  const databaseName = toUnquotedPostgresIdentifier(provisioner.generateDatabaseName());

  afterAll(async () => {
    await provisioner.removeDatabase(databaseName);
  });

  const buildMigrationsOptions = () => {
    return [
      {
        connections: [
          {
            migrationsDir: "test/__fixtures__/migrations",
            connectionUrl: provisioner.serverUrl,
            databaseName,
            watchMode: false,
            plugins: [kyselyPlugin],
            keepAlive: false,
          },
        ],
      },
    ];
  };

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "query against migrated schema",
        options: buildMigrationsOptions(),
        code: toKyselySource("sql<{ id: number; name: string }>`SELECT id, name FROM person`"),
      },
    ],
    invalid: [
      {
        name: "column missing from migrated schema",
        options: buildMigrationsOptions(),
        code: toKyselySource("sql<{ id: number }>`SELECT nonexistent FROM person`"),
        errors: [{ messageId: "invalidQuery" }],
      },
    ],
  });
});

describe("kysely integration: builder embedded sql (opt-in)", () => {
  const withBuilderConnection = usePluginTestDatabase({
    plugins: [{ ...kyselyPlugin, config: { builder: true } }],
    schema: `
      CREATE TABLE person (
        id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        first_name TEXT NOT NULL,
        name TEXT NOT NULL,
        bio TEXT
      );

      CREATE TABLE pet (
        id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        owner_id INTEGER REFERENCES person(id),
        name TEXT NOT NULL
      );
    `,
  });

  const toKyselyBuilderSource = (code: string) => {
    return `import { Kysely, sql, type SqlBool } from "kysely";
interface DB { person: { id: number; first_name: string; name: string; bio: string | null }; pet: { id: number; owner_id: number | null; name: string } }
declare const db: Kysely<DB>;
${code}`;
  };

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "embedded raw sql in .select(.as()) is validated",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select(sql<string>\`upper(first_name)\`.as("shout")).execute();`,
        ),
      },
      {
        name: "embedded raw sql in .where() is validated",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select("id").where(sql\`bio is not null\`).execute();`,
        ),
      },
      {
        name: "embedded raw sql in .where() with SqlBool is validated",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select("id").where(sql<SqlBool>\`bio is not null\`).execute();`,
        ),
      },
      {
        name: "embedded raw sql in .where() with boolean is validated",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select("id").where(sql<boolean>\`bio is not null\`).execute();`,
        ),
      },
      {
        name: "embedded raw sql in .where() with a branded boolean is validated",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select("id").where(sql<boolean & {}>\`bio is not null\`).execute();`,
        ),
      },
      {
        name: "embedded raw sql in .where() with a union including boolean is validated",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select("id").where(sql<boolean | null>\`bio is not null\`).execute();`,
        ),
      },
      {
        name: "typed fragment used as a binary where operand is not forced to boolean",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select("id").where(sql<number>\`length(name)\`, ">", 3).execute();`,
        ),
      },
      {
        name: "value interpolation in embedded sql is a bound param",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `declare const min: number;
db.selectFrom("person").select("id").where(sql\`id > \${min}\`).execute();`,
        ),
      },
      {
        name: "pure builder (no embedded raw sql) is left to Kysely's types",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select(["id", "first_name"]).execute();`,
        ),
      },
      {
        name: "dynamic identifier in embedded sql is skipped",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `declare const col: string;
db.selectFrom("person").select(sql\`\${sql.ref(col)}\`.as("x")).execute();`,
        ),
      },
      {
        name: "a literal union annotation matches the inferred literals",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select(sql<'none' | 'some'>\`CASE WHEN bio IS NULL THEN 'none' ELSE 'some' END\`.as("bio_state")).execute();`,
        ),
      },
      {
        name: "an any field in an embedded sql annotation matches like any other annotation",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select(sql<{ a: any; b: number }>\`json_build_object('a', name, 'b', id)\`.as("x")).execute();`,
        ),
      },
      {
        name: "dynamic select callback is skipped",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select((eb) => eb.fn.countAll().as("n")).execute();`,
        ),
      },
    ],
    invalid: [
      {
        name: "wrong column type in embedded sql select is detected",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select(sql<number>\`name || ' — ' || coalesce(bio, 'uncredited')\`.as("credit_line")).execute();`,
        ),
        output: toKyselyBuilderSource(
          `db.selectFrom("person").select(sql<string>\`name || ' — ' || coalesce(bio, 'uncredited')\`.as("credit_line")).execute();`,
        ),
        errors: [{ messageId: "incorrectTypeAnnotations", line: 4, column: 36 }],
      },
      {
        name: "a nullable field follows nullAsOptional like any other annotation",
        options: withBuilderConnection({ nullAsOptional: true }),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select(sql<{ bio: string | null }>\`json_build_object('bio', bio)\`.as("x")).execute();`,
        ),
        output: toKyselyBuilderSource(
          `db.selectFrom("person").select(sql<{ bio?: string | null }>\`json_build_object('bio', bio)\`.as("x")).execute();`,
        ),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "wrong type in embedded sql where is detected",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select("id").where(sql<number>\`bio is not null\`).execute();`,
        ),
        output: toKyselyBuilderSource(
          `db.selectFrom("person").select("id").where(sql<boolean>\`bio is not null\`).execute();`,
        ),
        errors: [{ messageId: "incorrectTypeAnnotations", line: 4, column: 48 }],
      },
      {
        name: "wrong type in a parenthesized embedded sql fragment is detected",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select((sql<number>\`upper(first_name)\`).as("shout")).execute();`,
        ),
        output: toKyselyBuilderSource(
          `db.selectFrom("person").select((sql<string>\`upper(first_name)\`).as("shout")).execute();`,
        ),
        errors: [{ messageId: "incorrectTypeAnnotations", line: 4, column: 37 }],
      },
      {
        name: "every wrong typed fragment in a query is reported",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select([sql<number>\`upper(first_name)\`.as("a"), sql<number>\`upper(name)\`.as("b")]).execute();`,
        ),
        output: toKyselyBuilderSource(
          `db.selectFrom("person").select([sql<string>\`upper(first_name)\`.as("a"), sql<string>\`upper(name)\`.as("b")]).execute();`,
        ),
        errors: [
          { messageId: "incorrectTypeAnnotations" },
          { messageId: "incorrectTypeAnnotations" },
        ],
      },
      {
        name: "nonexistent column in embedded sql squiggles the offending identifier",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select(sql<string>\`upper(nonexistent)\`.as("x")).execute();`,
        ),
        errors: [{ messageId: "invalidQuery", line: 4, column: 50, endLine: 4, endColumn: 61 }],
      },
      {
        name: "an error among several embedded sql fragments is located within the whole chain",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select([sql<string>\`upper(first_name)\`.as("a"), sql<string>\`upper(nonexistent)\`.as("b")]).execute();`,
        ),
        errors: [{ messageId: "invalidQuery", line: 4, column: 91, endLine: 4, endColumn: 102 }],
      },
      {
        name: "should report the last method when the last of several fragments ends too early",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select(sql<string>\`upper(name)\`.as("a")).where(sql<SqlBool>\`id =\`).execute()`,
        ),
        errors: [{ messageId: "invalidQuery", line: 4, column: 92, endLine: 4, endColumn: 99 }],
      },
      {
        name: "invalid function in embedded sql squiggles the function name",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select("id").where(sql<SqlBool>\`bogus_fn(id)\`).execute();`,
        ),
        errors: [{ messageId: "invalidQuery", line: 4, column: 57, endLine: 4, endColumn: 65 }],
      },
      {
        name: "unknown table in embedded sql squiggles the table reference",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select("id").where(sql<SqlBool>\`other.id is not null\`).execute();`,
        ),
        errors: [{ messageId: "invalidQuery", line: 4, column: 57, endLine: 4, endColumn: 62 }],
      },
      {
        name: "unknown qualified column in embedded sql squiggles the column reference",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").select(sql<boolean>\`person.bio2 is not null\`.as("c")).execute();`,
        ),
        errors: [{ messageId: "invalidQuery", line: 4, column: 45, endLine: 4, endColumn: 56 }],
      },
      {
        name: "recurring identifier squiggles the occurrence inside the failing fragment",
        options: withBuilderConnection(),
        code: toKyselyBuilderSource(
          `db.selectFrom("person").innerJoin("pet", "person.id", "pet.id").select(sql<SqlBool>\`CASE WHEN2 pet.name = 'x' THEN true ELSE NULL END\`.as("flag")).execute();`,
        ),
        errors: [{ messageId: "invalidQuery", line: 4, column: 96, endLine: 4, endColumn: 99 }],
      },
    ],
  });
});

function toKyselySource(code: string) {
  return `import { sql, Kysely } from "kysely"; declare const db: Kysely<any>; ${code}`;
}

function toUnquotedPostgresIdentifier(name: string) {
  return name.replace(/[^a-z0-9_]/gi, "_").toLowerCase();
}
