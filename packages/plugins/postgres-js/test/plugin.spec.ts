import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
  source: string;
  output: ToSQLResult;
};

const cases: Case[] = [
  {
    name: "plain sql tag",
    source: 'import postgres from "postgres"; const sql = postgres(); sql`SELECT 1`',
    output: { sql: "SELECT 1" },
  },
  {
    name: "target matching through query modifiers",
    source: 'import postgres from "postgres"; const sql = postgres(); sql`SELECT 1`.values()',
    output: { sql: "SELECT 1" },
  },
  {
    name: "target matching through raw query modifier",
    source: 'import postgres from "postgres"; const sql = postgres(); sql`SELECT 1`.raw()',
    output: { sql: "SELECT 1" },
  },
  {
    name: "target matching through describe query modifier",
    source: 'import postgres from "postgres"; const sql = postgres(); sql`SELECT 1`.describe()',
    output: { sql: "SELECT 1" },
  },
  {
    name: "target matching through execute query modifier",
    source: 'import postgres from "postgres"; const sql = postgres(); sql`SELECT 1`.execute()',
    output: { sql: "SELECT 1" },
  },
  {
    name: "target matching through cursor query modifier",
    source: 'import postgres from "postgres"; const sql = postgres(); sql`SELECT 1`.cursor()',
    output: { sql: "SELECT 1" },
  },
  {
    name: "target matching through forEach query modifier",
    source: `import postgres from "postgres"; const sql = postgres(); sql\`SELECT 1\`.forEach(() => {})`,
    output: { sql: "SELECT 1" },
  },
  {
    name: "dynamic column helper",
    source: `import postgres from "postgres"; const sql = postgres(); const columns = ["name", "age"]; sql\`SELECT \${sql(columns)} FROM users\``,
    output: { sql: 'SELECT "name", "age" FROM users' },
  },
  {
    name: "dynamic insert helper with selected columns",
    source: `import postgres from "postgres"; const sql = postgres(); const user = { name: "Murray", age: 68 }; sql\`INSERT INTO users \${sql(user, "name", "age")}\``,
    output: { sql: 'INSERT INTO users ("name", "age") values ($N, $N)' },
  },
  {
    name: "dynamic insert helper with selected column array",
    source: `import postgres from "postgres"; const sql = postgres(); const columns = ["name", "age"] as const; const user = { name: "Murray", age: 68, ignored: true }; sql\`INSERT INTO users \${sql(user, columns)}\``,
    output: { sql: 'INSERT INTO users ("name", "age") values ($N, $N)' },
  },
  {
    name: "dynamic insert helper with inferred columns",
    source: `import postgres from "postgres"; const sql = postgres(); const user = { name: "Murray", age: 68 }; sql\`INSERT INTO users \${sql(user)}\``,
    output: { sql: 'INSERT INTO users ("name", "age") values ($N, $N)' },
  },
  {
    name: "insert helper whose values are only known at runtime",
    source: `import postgres from "postgres"; const sql = postgres(); function insert(name: string, age: number) { return sql\`INSERT INTO users \${sql({ name, age })}\`; }`,
    output: { sql: 'INSERT INTO users ("name", "age") values ($N, $N)' },
  },
  {
    name: "multi-row insert helper",
    source: `import postgres from "postgres"; const sql = postgres(); const users = [{ name: "Murray", age: 68 }, { name: "Walter", age: 80 }]; sql\`INSERT INTO users \${sql(users)}\``,
    output: { sql: 'INSERT INTO users ("name", "age") values ($N, $N), ($N, $N)' },
  },
  {
    name: "multi-row insert helper with selected columns",
    source: `import postgres from "postgres"; const sql = postgres(); const users = [{ name: "Murray", age: 68, ignored: true }, { name: "Walter", age: 80, ignored: false }]; sql\`INSERT INTO users \${sql(users, "name", "age")}\``,
    output: { sql: 'INSERT INTO users ("name", "age") values ($N, $N), ($N, $N)' },
  },
  {
    name: "array value helper",
    source: `import postgres from "postgres"; const sql = postgres(); sql\`SELECT * FROM users WHERE age IN \${sql([68, 75, 23])}\``,
    output: { sql: "SELECT * FROM users WHERE age IN ($N, $N, $N)" },
  },
  {
    name: "array value helper whose values are only known at runtime",
    source: `import postgres from "postgres"; const sql = postgres(); function find(a: number, b: number) { return sql\`SELECT * FROM users WHERE age IN \${sql([a, b])}\`; }`,
    output: { sql: "SELECT * FROM users WHERE age IN ($N, $N)" },
  },
  {
    name: "array value helper in VALUES clause",
    source: `import postgres from "postgres"; const sql = postgres(); sql\`SELECT * FROM (VALUES \${sql(["a", "b", "c"])}) AS data(a, b, c)\``,
    output: { sql: "SELECT * FROM (VALUES ($N, $N, $N)) AS data(a, b, c)" },
  },
  {
    name: "matrix values helper",
    source: `import postgres from "postgres"; const sql = postgres(); const users = [[1, "John"], [2, "Jane"]]; sql\`SELECT * FROM (VALUES \${sql(users)}) AS data(id, name)\``,
    output: { sql: "SELECT * FROM (VALUES ($N, $N), ($N, $N)) AS data(id, name)" },
  },
  {
    name: "nested sql fragment variable",
    source: `import postgres from "postgres"; const sql = postgres(); const where = sql\`WHERE id = \${1}\`; sql\`SELECT * FROM users \${where}\``,
    output: { sql: "SELECT * FROM users WHERE id = $N" },
  },
  {
    name: "nested sql fragment expression",
    source: `import postgres from "postgres"; const sql = postgres(); sql\`SELECT * FROM users \${sql\`WHERE id = \${1}\`}\``,
    output: { sql: "SELECT * FROM users WHERE id = $N" },
  },
  {
    name: "identifier helper from string",
    source: `import postgres from "postgres"; const sql = postgres(); sql\`SELECT \${sql("id")} FROM \${sql("users")}\``,
    output: { sql: 'SELECT "id" FROM "users"' },
  },
  {
    name: "identifier helper from multiple strings",
    source: `import postgres from "postgres"; const sql = postgres(); sql\`SELECT \${sql("name", "age")} FROM users\``,
    output: { sql: 'SELECT "name", "age" FROM users' },
  },
  {
    name: "ISql-typed client tag",
    source: `import type { ISql } from "postgres"; async function run(sql: ISql) { return sql\`SELECT 1\`; }`,
    output: { sql: "SELECT 1" },
  },
  {
    name: "a user's own ISql type is not a postgres client",
    source: `type ISql = (strings: TemplateStringsArray) => void; function run(sql: ISql) { return sql\`SELECT 1\`; }`,
    output: { skipped: true },
  },
  {
    name: "a user's own namespaced Sql type is not a postgres client",
    source: `namespace db { export type Sql = (strings: TemplateStringsArray) => void; } function run(sql: db.Sql) { return sql\`SELECT 1\`; }`,
    output: { skipped: true },
  },
  {
    name: "a user's own generic Sql type is not a postgres client",
    source: `type Sql<T> = (strings: TemplateStringsArray) => T; function run(sql: Sql<number>) { return sql\`SELECT 1\`; }`,
    output: { skipped: true },
  },
  {
    name: "an untyped transaction callback parameter is a postgres client",
    source: `import postgres from "postgres"; const sql = postgres(); sql.begin((tx: any) => tx\`SELECT 1\`)`,
    output: { sql: "SELECT 1" },
  },
  {
    name: "a local value that shadows a transaction parameter is not a postgres client",
    source: `import postgres from "postgres"; const sql = postgres(); sql.begin((tx) => { const run = () => { const tx = (s: TemplateStringsArray) => s; return tx\`SELECT 1\`; }; return run; })`,
    output: { skipped: true },
  },
  {
    name: "identifier helper on ISql-typed client",
    source: `import type { ISql } from "postgres"; async function run(sql: ISql) { return sql\`SELECT \${sql("id")} FROM users\`; }`,
    output: { sql: 'SELECT "id" FROM users' },
  },
  {
    name: "raw sql fragment helper",
    source: `import postgres from "postgres"; const sql = postgres(); sql\`SELECT * FROM users ORDER BY \${sql\`age DESC\`}\``,
    output: { sql: "SELECT * FROM users ORDER BY age DESC" },
  },
  {
    name: "typed helper",
    source: `import postgres from "postgres"; const sql = postgres(); sql\`SELECT \${sql.typed([13, 37, 42, 80], 1337)}\``,
    output: { sql: "SELECT $N" },
  },
  {
    name: "named typed helper",
    source: `import postgres from "postgres";
const sql = postgres({
  types: {
    rect: {
      to: 1337,
      from: [1337],
      serialize: (rectangle: { x: number; y: number; width: number; height: number }) => [
        rectangle.x,
        rectangle.y,
        rectangle.width,
        rectangle.height,
      ],
      parse: ([x, y, width, height]: [number, number, number, number]) => ({ x, y, width, height }),
    },
  },
});
sql\`SELECT \${sql.typed.rect({ x: 13, y: 37, width: 42, height: 80 })}\``,
    output: { sql: "SELECT $N" },
  },
  {
    name: "unsafe helper embedded in template",
    source: `import postgres from "postgres"; const sql = postgres(); const password = "postgres"; sql\`CREATE ROLE friend_service WITH LOGIN PASSWORD \${sql.unsafe(\`'\${password}'\`)}\``,
    output: { sql: "CREATE ROLE friend_service WITH LOGIN PASSWORD 'postgres'" },
  },
  {
    name: "copy writable query",
    source: `import postgres from "postgres"; const sql = postgres(); sql\`COPY users (name, age) FROM STDIN\`.writable()`,
    output: { sql: "COPY users (name, age) FROM STDIN" },
  },
  {
    name: "copy readable query",
    source: `import postgres from "postgres"; const sql = postgres(); sql\`COPY users (name, age) TO STDOUT\`.readable()`,
    output: { sql: "COPY users (name, age) TO STDOUT" },
  },
  {
    name: "transaction tag via begin",
    source: `import postgres from "postgres"; const sql = postgres(); sql.begin((tx) => tx\`SELECT 1\`)`,
    output: { sql: "SELECT 1" },
  },
  {
    name: "transaction tag via savepoint",
    source: `import postgres from "postgres"; const sql = postgres(); sql.begin((tx) => tx.savepoint((sp) => sp\`SELECT 1\`))`,
    output: { sql: "SELECT 1" },
  },
  {
    name: "reserved connection tag",
    source: `import postgres from "postgres"; const sql = postgres(); async function run() { const reserved = await sql.reserve(); return reserved\`SELECT 1\`; }`,
    output: { sql: "SELECT 1" },
  },
  {
    name: 'array value helper with empty array maps "()" to "(null)", mirroring the postgres.js `in` builder',
    source: `import postgres from "postgres"; const sql = postgres(); sql\`SELECT * FROM users WHERE age IN \${sql([])}\``,
    output: { sql: "SELECT * FROM users WHERE age IN (null)" },
  },
  {
    name: 'values helper with empty array emits "()", mirroring the postgres.js `values` builder',
    source: `import postgres from "postgres"; const sql = postgres(); sql\`SELECT * FROM (VALUES \${sql([])}) AS data(a)\``,
    output: { sql: "SELECT * FROM (VALUES ()) AS data(a)" },
  },
  {
    name: "helper resolves via the last-positioned keyword, so a CAST's `AS` selects the `as` builder, mirroring postgres.js `Builder.build`",
    source: `import postgres from "postgres"; const sql = postgres(); const row = { status: "active" }; sql\`SELECT CAST(created_at AS date), \${sql(row)}\``,
    output: { sql: 'SELECT CAST(created_at AS date), $N AS "status"' },
  },
  {
    name: "insert helper whose column argument is only known at runtime",
    source: `import postgres from "postgres"; const sql = postgres(); function insert(name: string, column: string) { return sql\`INSERT INTO users \${sql({ name, age: 1 }, column)}\`; }`,
    output: { sql: "INSERT INTO users /* skipped */" },
  },
  {
    name: "matrix values helper with a row only known at runtime",
    source: `import postgres from "postgres"; const sql = postgres(); function list(row: [string, string]) { return sql\`SELECT * FROM (VALUES \${sql([["a", "b"], row])}) AS data(a, b)\`; }`,
    output: { sql: "SELECT * FROM (VALUES /* skipped */) AS data(a, b)" },
  },
  {
    name: "matrix values helper with rows only known at runtime",
    source: `import postgres from "postgres"; const sql = postgres(); function list(a: [string, string], b: [string, string]) { return sql\`SELECT * FROM (VALUES \${sql([a, b])}) AS data(a, b)\`; }`,
    output: { sql: "SELECT * FROM (VALUES /* skipped */) AS data(a, b)" },
  },
  {
    name: "insert helper with a property that refers to itself",
    source: `import postgres from "postgres"; const sql = postgres(); function insert(name: string) { var ignored: unknown = ignored; return sql\`INSERT INTO users \${sql({ name, ignored }, "name")}\`; }`,
    output: { sql: 'INSERT INTO users ("name") values ($N)' },
  },
  {
    name: "a client that refers to itself is not a postgres client",
    source: "var sql: any = sql; sql`SELECT 1`",
    output: { skipped: true },
  },
  {
    name: "a variable that refers to itself is a parameter",
    source: `import postgres from "postgres"; const sql = postgres(); var self: any = self; sql\`SELECT \${self}\``,
    output: { sql: "SELECT $1" },
  },
  {
    name: "raw sql fragment helper with undefined in its text",
    source: `import postgres from "postgres"; const sql = postgres(); sql\`SELECT \${sql.unsafe(\`'\${undefined}'\`)}\``,
    output: { sql: "SELECT 'undefined'" },
  },
  {
    name: "insert helper with a property built from many shared objects",
    source: `import postgres from "postgres"; const sql = postgres(); const a0 = { id: 1 }; ${Array.from({ length: 40 }, (_, i) => `const a${i + 1} = { l: a${i}, r: a${i} };`).join(" ")} function insert(name: string) { return sql\`INSERT INTO users \${sql({ name, ignored: a40 }, "name")}\`; }`,
    output: { sql: 'INSERT INTO users ("name") values ($N)' },
  },
];

describe("postgres-js plugin", () => {
  for (const testCase of cases) {
    it(testCase.name, () => {
      // ACT
      const result = driver.toSQL(testCase.source);

      // ASSERT
      expect(result).toEqual(testCase.output);
    });
  }
});

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("postgres-js integration", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-postgres-js", config: {} }],
    schema: `
      CREATE TABLE users (
        id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        name TEXT NOT NULL,
        age INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE accounts (
        id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        user_id INTEGER NOT NULL REFERENCES users(id)
      );

      CREATE TABLE ticket (
        id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        username TEXT NOT NULL,
        account INTEGER NOT NULL
      );

      CREATE TABLE camel_case (
        a_test INTEGER,
        b_test TEXT
      );

      INSERT INTO users (name, age) VALUES
        ('Murray', 68),
        ('Walter', 80);

      INSERT INTO accounts (user_id) VALUES
        (1),
        (2);
    `,
  });

  const toPostgresSource = (code: string) => {
    return `import postgres from "postgres"; const sql = postgres(); ${code}`;
  };

  const toWrappedPostgresSource = (code: string) => {
    return `import postgres from "postgres";
const sql = postgres();
const section = (_name: string, callback: () => unknown) => callback();
const example = (_name: string, callback: () => unknown) => callback();
section("wrapped", () => {
  example("case", () => {
    ${code};
  });
});`;
  };

  ruleTester.run("plain sql tags", rules["check-sql"], {
    valid: [],
    invalid: [
      {
        name: "valid query still requires type annotation",
        options: withConnection(),
        code: toPostgresSource("sql`SELECT id, name FROM users`"),
        output: toPostgresSource("sql<{ id: number; name: string }[]>`SELECT id, name FROM users`"),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "invalid column is reported",
        options: withConnection(),
        code: toPostgresSource("sql`SELECT nonexistent FROM users`"),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "parameterized query still requires type annotation",
        options: withConnection(),
        code: toPostgresSource("sql`SELECT * FROM users WHERE age > ${60}`"),
        output: toPostgresSource(
          "sql<{ id: number; name: string; age: number; created_at: Date; updated_at: Date }[]>`SELECT * FROM users WHERE age > ${60}`",
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
    ],
  });

  ruleTester.run("tags not named sql", rules["check-sql"], {
    valid: [
      {
        name: "should read the rows of a transaction's tag",
        options: withConnection(),
        code: toPostgresSource(
          "sql.begin(async (tx) => { await tx<{ id: number }[]>`SELECT id FROM users`; })",
        ),
      },
      {
        name: "should read the rows of a client with another name",
        options: withConnection(),
        code: 'import postgres from "postgres"; const db = postgres(); db<{ id: number }[]>`SELECT id FROM users`',
      },
      {
        name: "should keep the target's field transform for a tag with another name",
        options: withConnection({
          targets: [{ tag: "sql", transform: "{type}[]", fieldTransform: "camel" }],
        }),
        code: 'import postgres from "postgres"; const db = postgres(); db<{ aTest: number | null }[]>`SELECT a_test FROM camel_case`',
      },
      {
        name: "should keep the transform of a target that has only a wrapper",
        options: withConnection({
          targets: [{ wrapper: "client.query", transform: "{type}[]" }],
        }),
        code: toPostgresSource("sql<{ id: number }[]>`SELECT id FROM users`"),
      },
      {
        name: "should keep the options of a wrapper around the tag",
        options: withConnection({
          targets: [{ wrapper: "client.query", transform: "{type}[]", skipTypeAnnotations: true }],
        }),
        code: toPostgresSource("client.query(sql`SELECT id FROM users`)"),
      },
    ],
    invalid: [
      {
        name: "should check the types of a tag that no target names",
        options: withConnection({
          targets: [{ tag: "other", transform: "{type}[]", skipTypeAnnotations: true }],
        }),
        code: toPostgresSource("sql<{ id: string }[]>`SELECT id FROM users`"),
        output: toPostgresSource("sql<{ id: number }[]>`SELECT id FROM users`"),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "should check a tag against every target that names it",
        options: withConnection({
          targets: [
            { tag: "sql*", transform: "{type}[]", skipTypeAnnotations: true },
            { tag: "sql", transform: "{type}[]" },
          ],
        }),
        code: toPostgresSource("sql<{ id: string }[]>`SELECT id FROM users`"),
        output: toPostgresSource("sql<{ id: number }[]>`SELECT id FROM users`"),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
    ],
  });

  const toTargetOptions = (...targets: { tag: string; skipTypeAnnotations?: boolean }[]) => {
    const connections = targets.flatMap((target) => {
      const [options] = withConnection({ targets: [{ ...target, transform: "{type}[]" }] });
      return options.connections;
    });

    return [{ connections }];
  };

  const toTagSource = (code: string) => {
    return `import postgres from "postgres"; const sqlA = postgres(); const sqlB = postgres(); ${code}`;
  };

  ruleTester.run("tags with several connections", rules["check-sql"], {
    valid: [
      {
        name: "should check a tag only against the connection that names it",
        options: toTargetOptions({ tag: "sqlA" }, { tag: "sqlB", skipTypeAnnotations: true }),
        code: toTagSource("sqlB<{ id: string }[]>`SELECT id FROM users`"),
      },
    ],
    invalid: [
      {
        name: "should check a tag that a later connection names",
        options: toTargetOptions({ tag: "sqlA", skipTypeAnnotations: true }, { tag: "sqlB" }),
        code: toTagSource("sqlB<{ id: string }[]>`SELECT id FROM users`"),
        output: toTagSource("sqlB<{ id: number }[]>`SELECT id FROM users`"),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "should check a tag against every connection that names it",
        options: toTargetOptions({ tag: "sqlA" }, { tag: "sql*" }),
        code: toTagSource("sqlA`SELECT nope FROM users`"),
        errors: [{ messageId: "invalidQuery" }, { messageId: "invalidQuery" }],
      },
      {
        name: "should check a tag that no connection names against every connection",
        options: toTargetOptions({ tag: "sqlC" }, { tag: "sqlD" }),
        code: toTagSource("sqlA`SELECT nope FROM users`"),
        errors: [{ messageId: "invalidQuery" }, { messageId: "invalidQuery" }],
      },
    ],
  });

  ruleTester.run("query modifiers", rules["check-sql"], {
    valid: [
      {
        name: "copy writable query is valid",
        options: withConnection(),
        code: toPostgresSource("sql`COPY users (name, age) FROM STDIN`.writable()"),
      },
      {
        name: "copy readable query is valid",
        options: withConnection(),
        code: toPostgresSource("sql`COPY users (name, age) TO STDOUT`.readable()"),
      },
    ],
    invalid: [
      {
        name: "raw modifier is linted",
        options: withConnection(),
        code: toPostgresSource("sql`SELECT id FROM users`.raw()"),
        output: toPostgresSource("sql<{ id: number }[]>`SELECT id FROM users`.raw()"),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "describe modifier is linted",
        options: withConnection(),
        code: toPostgresSource("sql`SELECT id FROM users`.describe()"),
        output: toPostgresSource("sql<{ id: number }[]>`SELECT id FROM users`.describe()"),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "execute modifier is linted",
        options: withConnection(),
        code: toPostgresSource("sql`SELECT id FROM users`.execute()"),
        output: toPostgresSource("sql<{ id: number }[]>`SELECT id FROM users`.execute()"),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "cursor modifier is linted",
        options: withConnection(),
        code: toPostgresSource("sql`SELECT id FROM users`.cursor()"),
        output: toPostgresSource("sql<{ id: number }[]>`SELECT id FROM users`.cursor()"),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "forEach modifier is linted",
        options: withConnection(),
        code: toPostgresSource("sql`SELECT id FROM users`.forEach(() => {})"),
        output: toPostgresSource("sql<{ id: number }[]>`SELECT id FROM users`.forEach(() => {})"),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "simple modifier still catches multiple statements",
        options: withConnection(),
        code: toPostgresSource("sql`SELECT 1; SELECT 2;`.simple()"),
        errors: [{ messageId: "invalidQuery" }],
      },
    ],
  });

  ruleTester.run("helper expressions", rules["check-sql"], {
    valid: [
      {
        name: "ISql-typed client with identifier helper is valid",
        options: withConnection(),
        code: `import type { ISql } from "postgres";
async function withISql(sql: ISql) {
  return await sql<{ id: number | null }[]>\`SELECT \${sql("id")} FROM (VALUES (1), (NULL::integer)) AS records (id)\`;
}`,
      },
    ],
    invalid: [
      {
        name: "identifier helper from string is linted",
        options: withConnection(),
        code: toPostgresSource('sql`SELECT ${sql("id")} FROM ${sql("users")}`'),
        output: toPostgresSource('sql<{ id: number }[]>`SELECT ${sql("id")} FROM ${sql("users")}`'),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "dynamic column helper is linted",
        options: withConnection(),
        code: toPostgresSource(
          'const columns = ["name", "age"]; sql`SELECT ${sql(columns)} FROM users`',
        ),
        output: toPostgresSource(
          'const columns = ["name", "age"]; sql<{ name: string; age: number }[]>`SELECT ${sql(columns)} FROM users`',
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "multiple identifier helper is linted",
        options: withConnection(),
        code: toPostgresSource('sql`SELECT ${sql("name", "age")} FROM users`'),
        output: toPostgresSource(
          'sql<{ name: string; age: number }[]>`SELECT ${sql("name", "age")} FROM users`',
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "dynamic insert helper is linted",
        options: withConnection(),
        code: toPostgresSource(
          'const user = { name: "Murray", age: 68 }; sql`INSERT INTO users ${sql(user)} RETURNING id`',
        ),
        output: toPostgresSource(
          'const user = { name: "Murray", age: 68 }; sql<{ id: number }[]>`INSERT INTO users ${sql(user)} RETURNING id`',
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "dynamic insert helper with runtime values is linted",
        options: withConnection(),
        code: toPostgresSource(
          "function insert(name: string, age: number) { return sql`INSERT INTO users ${sql({ name, age })} RETURNING id`; }",
        ),
        output: toPostgresSource(
          "function insert(name: string, age: number) { return sql<{ id: number }[]>`INSERT INTO users ${sql({ name, age })} RETURNING id`; }",
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "dynamic insert helper with column array is linted",
        options: withConnection(),
        code: toPostgresSource(
          'const columns = ["name", "age"] as const; const user = { name: "Walter", age: 80, ignored: true }; sql`INSERT INTO users ${sql(user, columns)} RETURNING id`',
        ),
        output: toPostgresSource(
          'const columns = ["name", "age"] as const; const user = { name: "Walter", age: 80, ignored: true }; sql<{ id: number }[]>`INSERT INTO users ${sql(user, columns)} RETURNING id`',
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "dynamic update helper still catches bad columns",
        options: withConnection(),
        code: toPostgresSource(
          'const user = { id: 1, name: "Murray", age: 69 }; sql`UPDATE users SET ${sql(user, "name", "age")} WHERE nonexistent = ${user.id}`',
        ),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "dynamic update helper with column array is linted",
        options: withConnection(),
        code: toPostgresSource(
          'const columns = ["name", "age"] as const; const user = { id: 1, name: "Murray", age: 69 }; sql`UPDATE users SET ${sql(user, columns)} WHERE id = ${user.id} RETURNING id`',
        ),
        output: toPostgresSource(
          'const columns = ["name", "age"] as const; const user = { id: 1, name: "Murray", age: 69 }; sql<{ id: number }[]>`UPDATE users SET ${sql(user, columns)} WHERE id = ${user.id} RETURNING id`',
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "multi-row insert helper with selected columns is linted",
        options: withConnection(),
        code: toPostgresSource(
          'const users = [{ name: "Murray", age: 68, ignored: true }, { name: "Walter", age: 80, ignored: false }]; sql`INSERT INTO users ${sql(users, "name", "age")} RETURNING id`',
        ),
        output: toPostgresSource(
          'const users = [{ name: "Murray", age: 68, ignored: true }, { name: "Walter", age: 80, ignored: false }]; sql<{ id: number }[]>`INSERT INTO users ${sql(users, "name", "age")} RETURNING id`',
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "array helper in IN clause is linted",
        options: withConnection(),
        code: toPostgresSource("sql`SELECT id FROM users WHERE age IN ${sql([68, 75, 23])}`"),
        output: toPostgresSource(
          "sql<{ id: number }[]>`SELECT id FROM users WHERE age IN ${sql([68, 75, 23])}`",
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "array helper in VALUES clause is linted",
        options: withConnection(),
        code: toPostgresSource(
          'sql`SELECT data.a::text AS a, data.b::text AS b, data.c::text AS c FROM (VALUES ${sql(["a", "b", "c"])}) AS data(a, b, c)`',
        ),
        output: toPostgresSource(
          'sql<{ a: string | null; b: string | null; c: string | null }[]>`SELECT data.a::text AS a, data.b::text AS b, data.c::text AS c FROM (VALUES ${sql(["a", "b", "c"])}) AS data(a, b, c)`',
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "matrix helper in VALUES clause is linted",
        options: withConnection(),
        code: toPostgresSource(
          'const rows = [[1, "John"], [2, "Jane"]]; sql`SELECT data.id::int AS id, data.name::text AS name FROM (VALUES ${sql(rows)}) AS data(id, name)`',
        ),
        output: toPostgresSource(
          'const rows = [[1, "John"], [2, "Jane"]]; sql<{ id: number | null; name: string | null }[]>`SELECT data.id::int AS id, data.name::text AS name FROM (VALUES ${sql(rows)}) AS data(id, name)`',
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
    ],
  });

  ruleTester.run("nested fragments", rules["check-sql"], {
    valid: [
      {
        name: "inline sql fragment expression is valid",
        options: withConnection(),
        code: toPostgresSource(
          "sql<{ id: number; name: string; age: number; created_at: Date; updated_at: Date }[]>`SELECT * FROM users ${sql`WHERE id = ${1}`}`",
        ),
      },
      {
        name: "fragment variable used later is valid",
        options: withConnection(),
        code: toPostgresSource(
          "const where = sql`WHERE id = ${1}`; function run() { sql<{ id: number; name: string; age: number; created_at: Date; updated_at: Date }[]>`SELECT * FROM users ${where}` }",
        ),
      },
      {
        name: "inline sql fragment expression inside callback is valid",
        options: withConnection(),
        code: toWrappedPostgresSource(
          "void sql<{ id: number; name: string; age: number; created_at: Date; updated_at: Date }[]>`SELECT * FROM users ${sql`WHERE id = ${1}`}`",
        ),
      },
      {
        name: "fragment imported from another file is inlined",
        options: withConnection(),
        code: toPostgresSource(
          'import { where } from "./fragments"; sql<{ id: number; name: string; age: number; created_at: Date; updated_at: Date }[]>`SELECT * FROM users ${where}`',
        ),
      },
    ],
    invalid: [
      {
        name: "invalid SQL inside a fragment imported from another file is reported",
        options: withConnection(),
        code: toPostgresSource(
          'import { invalidWhere } from "./fragments"; sql`SELECT * FROM users ${invalidWhere}`',
        ),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "nested sql fragment variable is linted",
        options: withConnection(),
        code: toPostgresSource(
          "const where = sql`WHERE id = ${1}`; sql`SELECT * FROM users ${where}`",
        ),
        output: toPostgresSource(
          "const where = sql`WHERE id = ${1}`; sql<{ id: number; name: string; age: number; created_at: Date; updated_at: Date }[]>`SELECT * FROM users ${where}`",
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "invalid SQL inside nested fragment is reported",
        options: withConnection(),
        code: toPostgresSource(
          "const where = sql`WHERE nonexistent = ${1}`; sql`SELECT * FROM users ${where}`",
        ),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "raw ordering fragment is linted",
        options: withConnection(),
        code: toPostgresSource("sql`SELECT * FROM users ORDER BY ${sql`age DESC`}`"),
        output: toPostgresSource(
          "sql<{ id: number; name: string; age: number; created_at: Date; updated_at: Date }[]>`SELECT * FROM users ORDER BY ${sql`age DESC`}`",
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
    ],
  });

  ruleTester.run("typed helpers", rules["check-sql"], {
    valid: [
      {
        name: "should lint an array whose type parameter gets a default",
        options: withConnection(),
        code: toPostgresSource(
          "export function list(ids: number[], type: number) { var type = type || 1007; return sql<{ id: number }[]>`SELECT id FROM users WHERE id = ANY(${sql.array(ids, type)})`; }",
        ),
      },
      {
        name: "sql.typed with the number of a built-in type",
        options: withConnection(),
        code: toPostgresSource(
          [
            "sql<{ n: number; flag: boolean }[]>`SELECT ${sql.typed(42, 23)} AS n, ${sql.typed(true, 16)} AS flag`",
            "sql<{ ids: number[] }[]>`SELECT ${sql.typed([1, 2], 1007)} AS ids`",
          ].join(";\n"),
        ),
      },
      {
        name: "sql.typed with a value that can be null",
        options: withConnection(),
        code: toPostgresSource(
          [
            "const age = null as number | null",
            "sql<{ age: number | null }[]>`SELECT ${sql.typed(age, 23)} AS age`",
          ].join(";\n"),
        ),
      },
      {
        name: "sql.json in a list of columns",
        options: withConnection(),
        code: toPostgresSource(
          [
            "sql<{ a: unknown; b: unknown }[]>`SELECT ${sql.json('id')} AS a, ${sql.json({ id: 1 })} AS b FROM users`",
            "const data = sql.json({ id: 1 })",
            "sql<{ data: unknown }[]>`SELECT ${data} AS data`",
          ].join(";\n"),
        ),
      },
      {
        name: "sql.array in a list of columns",
        options: withConnection(),
        code: toPostgresSource(
          [
            "sql<{ names: string[] }[]>`SELECT ${sql.array(['id', 'name'])} AS names FROM users`",
            "sql<{ flags: boolean[] }[]>`SELECT ${sql.array([true, false])} AS flags`",
            "sql<{ ids: number[] }[]>`SELECT ${sql.array([1, 2], 23)} AS ids`",
          ].join(";\n"),
        ),
      },
      {
        name: "sql.array compared with a column",
        options: withConnection(),
        code: toPostgresSource(
          [
            "sql<{ id: number }[]>`SELECT id FROM users WHERE name = ANY(${sql.array(['Ada'])})`",
            "sql<{ id: number }[]>`SELECT id FROM users WHERE id = ANY(${sql.array([1, 2], 23)})`",
          ].join(";\n"),
        ),
      },
      {
        name: "a helper created in another file",
        options: withConnection(),
        code: toPostgresSource(
          [
            "import { one, none } from './values'",
            "sql<{ one: number; none: number | null }[]>`SELECT ${one} AS one, ${none} AS none`",
          ].join(";\n"),
        ),
      },
      {
        name: "a helper whose value has a generic type",
        options: withConnection(),
        code: toPostgresSource(
          [
            "function read<T extends number | null>(value: T) { return sql<{ v: number | null }[]>`SELECT ${sql.typed(value, 23)} AS v`; }",
            "function load<T>(value: T) { return sql<{ v: number | null }[]>`SELECT ${sql.typed(value, 23)} AS v`; }",
            "function find<T extends number>(value: T) { return sql<{ v: number }[]>`SELECT ${sql.typed(value, 23)} AS v`; }",
          ].join(";\n"),
        ),
      },
      {
        name: "a variable that gets another helper later",
        options: withConnection(),
        code: toPostgresSource(
          [
            "let value = sql.typed(1, 23)",
            "value = sql.typed(null, 23)",
            "sql<{ n: number | null }[]>`SELECT ${value}::int AS n`",
          ].join(";\n"),
        ),
      },
      {
        name: "a type number that changes later",
        options: withConnection(),
        code: toPostgresSource(
          [
            "let oid = 23",
            "oid = 16",
            "sql<{ flag: boolean }[]>`SELECT ${sql.typed(true, oid)}::bool AS flag`",
            "sql<{ id: number }[]>`SELECT id FROM users WHERE ${sql.typed(true, oid)}`",
          ].join(";\n"),
        ),
      },
      {
        name: "sql.array with elements of a generic type",
        options: withConnection(),
        code: toPostgresSource(
          [
            "function read<T extends boolean>(values: T[]) { return sql<{ flags: boolean[] }[]>`SELECT ${sql.array(values)} AS flags`; }",
            "function find<T>(ids: T[]) { return sql<{ id: number }[]>`SELECT id FROM users WHERE id = ANY(${sql.array(ids)})`; }",
          ].join(";\n"),
        ),
      },
      {
        name: "sql.array with a fixed length or with nulls",
        options: withConnection(),
        code: toPostgresSource(
          [
            "const pair: [number, number] = [1, 2]",
            "sql<{ id: number }[]>`SELECT id FROM users WHERE id = ANY(${sql.array(pair, 23)})`",
            "sql<{ flags: boolean[] }[]>`SELECT ${sql.array([true, null])} AS flags`",
          ].join(";\n"),
        ),
      },
      {
        name: "a client named like a helper",
        options: withConnection(),
        code: [
          "import postgres from 'postgres'",
          "const json = postgres()",
          "json<{ id: number }[]>`SELECT ${json('id')} FROM users`",
        ].join(";\n"),
      },
    ],
    invalid: [
      {
        name: "inline sql.typed helper is linted",
        options: withConnection(),
        code: toPostgresSource("sql`SELECT ${sql.typed([13, 37, 42, 80], 1337)}::text AS typed`"),
        output: toPostgresSource(
          "sql<{ typed: string }[]>`SELECT ${sql.typed([13, 37, 42, 80], 1337)}::text AS typed`",
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "named sql.typed helper is linted",
        options: withConnection(),
        code: `import postgres from "postgres";
const sql = postgres({
  types: {
    rect: {
      to: 1337,
      from: [1337],
      serialize: (rectangle: { x: number; y: number; width: number; height: number }) => [
        rectangle.x,
        rectangle.y,
        rectangle.width,
        rectangle.height,
      ],
      parse: ([x, y, width, height]: [number, number, number, number]) => ({ x, y, width, height }),
    },
  },
});
sql\`SELECT \${sql.typed.rect({ x: 13, y: 37, width: 42, height: 80 })} AS rect\``,
        output: `import postgres from "postgres";
const sql = postgres({
  types: {
    rect: {
      to: 1337,
      from: [1337],
      serialize: (rectangle: { x: number; y: number; width: number; height: number }) => [
        rectangle.x,
        rectangle.y,
        rectangle.width,
        rectangle.height,
      ],
      parse: ([x, y, width, height]: [number, number, number, number]) => ({ x, y, width, height }),
    },
  },
});
sql<{ rect: string }[]>\`SELECT \${sql.typed.rect({ x: 13, y: 37, width: 42, height: 80 })} AS rect\``,
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
    ],
  });
});
