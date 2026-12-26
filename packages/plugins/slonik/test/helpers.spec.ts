import path from "node:path";
import dedent from "dedent";
import { describe } from "vitest";
import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

const CAST_HINT =
  "Hint: No operator matches the given name and argument types. You might need to add explicit type casts.";

const NULL_HINT =
  "Hint: PostgreSQL prepares this statement but refuses it when this value is null (23502).";

describe("Slonik helpers that hold other SQL", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-slonik", config: {} }],
    schema: `
      CREATE TABLE customer (
        id INTEGER PRIMARY KEY,
        public_id UUID NOT NULL,
        name TEXT NOT NULL,
        email TEXT,
        avatar BYTEA,
        settings JSONB NOT NULL DEFAULT '{}'
      );
    `,
  });

  const toSource = (code: string) =>
    `import { sql, type ArraySqlToken, type BinarySqlToken, type BooleanExpressionSqlToken, type FragmentSqlToken, type IdentifierSqlToken, type ListSqlToken, type QuerySqlToken, type UnnestSqlToken, type ValueExpression } from "slonik"; import { z } from "zod";\n${code}`;

  const accept = (name: string, code: string) => ({
    name: `should ${name}`,
    options: withConnection({ enforceType: "fix" }),
    code: toSource(code),
  });

  const reportQuery = (name: string, code: string, error: string) => ({
    ...accept(name, code),
    errors: [{ messageId: "invalidQuery" as const, data: { error } }],
  });

  const reportSchema = (name: string, code: string, expected: string) => ({
    ...accept(name, code),
    output: toSource(code.replace(/z\.object\(.*?\}\)/, expected)),
    errors: [
      {
        messageId: "pluginError" as const,
        data: { error: `Zod schema does not match query result.\n\tExpected: ${expected}` },
      },
    ],
  });

  ruleTester.run("correct queries", rules["check-sql"], {
    valid: [
      accept(
        "accept conditions joined by a glue that holds a value",
        dedent`
          export const find = (id: number, isListed: boolean, name: string, email: string) =>
            sql.unsafe\`
              SELECT id FROM customer
              WHERE \${sql.join(
                [sql.fragment\`id = \${id}\`, sql.fragment\`name = \${name}\`, sql.fragment\`email = \${email}\`],
                sql.fragment\` AND \${isListed} AND \`,
              )}
            \`;
        `,
      ),
      accept(
        "accept a search built with sql.and and sql.or",
        dedent`
          export function search(filter: { name?: string; ids: string; isAdmin: boolean }) {
            return sql.type(z.object({ id: z.number(), email: z.string().nullable() }))\`
              SELECT id, email FROM customer
              WHERE \${sql.and([
                true,
                filter.name !== undefined && sql.fragment\`name ILIKE \${filter.name}\`,
                filter.ids ? sql.fragment\`public_id = \${sql.uuid(filter.ids)}\` : null,
                sql.or([filter.isAdmin, sql.fragment\`email IS NOT NULL\`]),
              ])}
            \`;
          }
        `,
      ),
      accept(
        "accept a query inside another query",
        dedent`
          const named = sql.type(z.object({ id: z.number() }))\`SELECT id FROM customer WHERE name = \${"Ada"}\`;
          sql.type(z.object({ total: z.bigint() }))\`SELECT count(*) AS total FROM (\${named}) AS named\`;
        `,
      ),
      accept(
        "accept a value token received as an argument in a fragment",
        dedent`
          export function setAvatar(avatar: BinarySqlToken | null) {
            const assignment = sql.fragment\`avatar = \${avatar}\`;
            return sql.unsafe\`UPDATE customer SET \${assignment}\`;
          }
        `,
      ),
      accept(
        "accept a column proven not null by a filter that is always present",
        'sql.type(z.object({ email: z.string() }))`SELECT email FROM customer WHERE ${sql.and([sql.fragment`email = ${"a"}`])}`;',
      ),
      accept(
        "accept two values of different types in one fragment",
        dedent`
          export const find = (name: string, id: number) =>
            sql.unsafe\`SELECT id FROM customer WHERE \${sql.fragment\`name = \${name} AND id = \${id}\`}\`;
        `,
      ),
      accept(
        "accept sql.jsonb with a value that can be null",
        "export const save = (settings: { theme: string } | null) => sql.unsafe`UPDATE customer SET settings = ${sql.jsonb(settings)}`;",
      ),
      accept(
        "accept sql.jsonb with a value that can be null in a fragment",
        dedent`
          export function save(settings: { theme: string } | null) {
            const assignment = sql.fragment\`settings = \${sql.jsonb(settings)}\`;
            return sql.unsafe\`UPDATE customer SET \${assignment}\`;
          }
        `,
      ),
    ],
    invalid: [],
  });

  ruleTester.run("a write that tests its value for null", rules["check-sql"], {
    valid: [
      { place: "the query", sql: "SET name = ${name} WHERE ${name}::text IS NOT NULL" },
      {
        place: "one fragment with the write",
        sql: "SET ${sql.fragment`name = ${name} WHERE ${name}::text IS NOT NULL`}",
      },
      {
        place: "a fragment after the write",
        sql: "SET name = ${name} ${sql.fragment`WHERE ${name}::text IS NOT NULL`}",
      },
      {
        place: "the query after a fragment that writes",
        sql: "SET ${sql.fragment`name = ${name}`} WHERE ${name}::text IS NOT NULL",
      },
      {
        place: "sql.and",
        sql: "SET name = ${name} WHERE ${sql.and([sql.fragment`${name}::text IS NOT NULL`])}",
      },
    ].map(({ place, sql }) => {
      return accept(
        `accept the test in ${place}`,
        `export const rename = (name: string | null) => sql.unsafe\`UPDATE customer ${sql}\`;`,
      );
    }),
    invalid: [
      reportQuery(
        "report a value that can be null in sql.join",
        "export const update = (name: string | null, email: string) => sql.unsafe`UPDATE customer SET (email, name) = ROW(${sql.join([email, name], sql.fragment`, `)})`;",
        `null value in column "name" of relation "customer" violates not-null constraint\n${NULL_HINT}`,
      ),
      reportQuery(
        "report a write whose fragment tests another value",
        "export const rename = (name: string | null, other: string | null) => sql.unsafe`UPDATE customer SET ${sql.fragment`name = ${name} WHERE ${other}::text IS NOT NULL`}`;",
        `null value in column "name" of relation "customer" violates not-null constraint\n${NULL_HINT}`,
      ),
    ],
  });

  ruleTester.run("a query whose SQL comes from elsewhere", rules["check-sql"], {
    valid: [
      ...[
        { token: "ArraySqlToken<number>", sql: "FROM customer WHERE id = ANY(${token})" },
        { token: "BooleanExpressionSqlToken", sql: "FROM customer WHERE ${token}" },
        { token: "FragmentSqlToken", sql: "FROM customer ${token}" },
        { token: "IdentifierSqlToken", sql: "FROM ${token}" },
        { token: "ListSqlToken", sql: "FROM customer WHERE id IN (${token})" },
        { token: "QuerySqlToken", sql: "FROM (${token}) AS inner_query" },
        { token: "UnnestSqlToken", sql: "FROM ${token} AS item(id)" },
      ].map(({ token, sql }) => ({
        source: `a ${token} received as an argument`,
        code: `export const find = (token: ${token}) => sql.unsafe\`SELECT nonexistent ${sql}\`;`,
      })),
      {
        source: "a value that may be any token",
        code: "export const find = (value: ValueExpression) => sql.unsafe`SELECT nonexistent FROM customer WHERE name = ${value}`;",
      },
      {
        source: "a filter that may be null",
        code: "type Where = FragmentSqlToken | null; export const find = (where: Where) => sql.unsafe`SELECT nonexistent FROM customer ${where}`;",
      },
      {
        source: "a filter that may be null, in a fragment",
        code: "type Where = FragmentSqlToken | null; export const find = (where: Where) => sql.unsafe`SELECT nonexistent FROM customer ${sql.fragment`${where}`}`;",
      },
      {
        source: "a member of sql.and received as an argument",
        code: "export const find = (filter?: BooleanExpressionSqlToken) => sql.unsafe`SELECT nonexistent FROM customer WHERE ${sql.and([filter])}`;",
      },
      {
        source: "a list received as an argument",
        code: "export const find = (ids: number[]) => sql.unsafe`SELECT nonexistent FROM customer WHERE id IN (${sql.join(ids, sql.fragment`, `)})`;",
      },
      {
        source: "a list that includes another list",
        code: 'export const find = (extra: FragmentSqlToken[]) => sql.unsafe`SELECT nonexistent, ${sql.list([...extra, sql.identifier(["id"])])} FROM customer`;',
      },
      {
        source: "a choice with a fragment from a function",
        code: "declare const buildFilter: () => FragmentSqlToken; export const find = (byName: boolean) => sql.unsafe`SELECT nonexistent FROM customer WHERE ${sql.or([byName ? buildFilter() : sql.fragment`id = 1`])}`;",
      },
      {
        source: "a list exported by another file",
        code: 'import { columns } from "./columns"; sql.unsafe`SELECT ${sql.list(columns)} FROM customer`;',
      },
      {
        source: "a list that can be reassigned",
        code: dedent`
          let columns = [sql.identifier(["nonexistent"])];
          sql.unsafe\`SELECT \${sql.list(columns)} FROM customer\`;
        `,
      },
      {
        source: "a list that gets more members later",
        code: dedent`
          const columns = [sql.fragment\`id\`];
          columns.push(sql.fragment\`name\`);
          sql.type(z.object({ id: z.number(), name: z.string() }))\`SELECT \${sql.list(columns)} FROM customer\`;
        `,
      },
      {
        source: "a fragment that can be reassigned",
        code: dedent`
          let source = sql.fragment\`FROM customer\`;
          source = sql.fragment\`\${source} JOIN customer AS friend ON friend.id = customer.id\`;
          sql.unsafe\`SELECT friend.name \${source}\`;
        `,
      },
      {
        source: "a fragment with a value that can be reassigned",
        code: dedent`
          export function find(name: string) {
            let source = sql.fragment\`FROM customer WHERE name = \${name}\`;
            source = sql.fragment\`FROM customer AS friend WHERE friend.name = \${name}\`;
            return sql.unsafe\`SELECT friend.id \${source}\`;
          }
        `,
      },
      {
        source: "a query that can be reassigned",
        code: dedent`
          let inner = sql.unsafe\`SELECT id FROM customer\`;
          inner = sql.unsafe\`SELECT name FROM customer\`;
          sql.unsafe\`SELECT inner_query.name FROM (\${inner}) AS inner_query\`;
        `,
      },
    ].map(({ source, code }) => accept(`skip a query with ${source}`, code)),
    invalid: [],
  });

  ruleTester.run("mistakes", rules["check-sql"], {
    valid: [],
    invalid: [
      reportQuery(
        "report an unknown column in sql.and",
        "sql.unsafe`SELECT id FROM customer WHERE ${sql.and([sql.fragment`id = 1`, sql.fragment`missing = 1`])}`",
        'column "missing" does not exist',
      ),
      reportQuery(
        "report an unknown column in a member of sql.or that may be absent",
        dedent`
          export const search = (name?: string) =>
            sql.unsafe\`SELECT id FROM customer WHERE \${sql.or([sql.fragment\`id = 1\`, name ? sql.fragment\`missing = \${name}\` : null])}\`;
        `,
        'column "missing" does not exist',
      ),
      reportQuery(
        "report an unknown column in a query inside another query",
        dedent`
          const named = sql.unsafe\`SELECT id FROM customer\`;
          sql.unsafe\`SELECT named.missing FROM (\${named}) AS named\`;
        `,
        "column named.missing does not exist",
      ),
      reportSchema(
        "report a wrong schema when a filter may be absent",
        dedent`
          export const search = (n?: string) =>
            sql.type(z.object({ name: z.number() }))\`SELECT name FROM customer WHERE \${sql.and([n !== undefined && sql.fragment\`name = \${n}\`])}\`;
        `,
        "z.object({ name: z.string() })",
      ),
      ...[
        { filter: "name !== undefined && sql.fragment`email = ${name}`", form: "&&" },
        { filter: "name ? sql.fragment`email = ${name}` : null", form: "a ternary" },
        {
          filter: "exact && name !== undefined && sql.fragment`email = ${name}`",
          form: "two conditions",
        },
      ].map(({ filter, form }) => {
        return reportSchema(
          `report a column that is null when its filter is left out by ${form}`,
          `export const search = (name?: string, exact?: boolean) => sql.type(z.object({ email: z.string() }))\`SELECT email FROM customer WHERE \${sql.and([${filter}])}\`;`,
          "z.object({ email: z.string().nullable() })",
        );
      }),
      {
        ...accept(
          "report both lists of the same name in two functions",
          dedent`
            export const find = (name: string) => {
              const filters = [sql.fragment\`missing = \${name}\`];
              return sql.unsafe\`SELECT id FROM customer WHERE \${sql.and(filters)}\`;
            };

            export const count = (name: string) => {
              const filters = [sql.fragment\`absent = \${name}\`];
              return sql.unsafe\`SELECT count(*) FROM customer WHERE \${sql.and(filters)}\`;
            };
          `,
        ),
        errors: ["missing", "absent"].map((column) => ({
          messageId: "invalidQuery" as const,
          data: { error: `column "${column}" does not exist` },
        })),
      },
      reportQuery(
        "report an unknown column in sql.prepared inside another query",
        dedent`
          const named = sql.prepared("named", z.object({ id: z.number() }))\`SELECT id FROM customer\`;
          sql.unsafe\`SELECT named.missing FROM (\${named}) AS named\`;
        `,
        "column named.missing does not exist",
      ),
      reportSchema(
        "report a wrong schema for columns listed with sql.join",
        dedent`
          const columns = [sql.identifier(["id"]), sql.identifier(["name"])];
          sql.type(z.object({ id: z.number() }))\`SELECT \${sql.join(columns, sql.fragment\`, \`)} FROM customer\`;
        `,
        "z.object({ id: z.number(), name: z.string() })",
      ),
      reportQuery(
        "report an unknown column in a member behind two conditions",
        dedent`
          export const search = (name?: string, exact?: boolean) =>
            sql.unsafe\`SELECT id FROM customer WHERE \${sql.and([name !== undefined && (exact ? sql.fragment\`missing = \${name}\` : null)])}\`;
        `,
        'column "missing" does not exist',
      ),
      reportQuery(
        "report a value of the wrong type after sql.unnest",
        dedent`
          export const find = (rows: [number, string][], total: number) => {
            const source = sql.fragment\`FROM \${sql.unnest(rows, ["int4", "text"])} AS item(id, label) WHERE label = \${total}\`;
            return sql.unsafe\`SELECT item.id \${source}\`;
          };
        `,
        `operator does not exist: text = integer\n${CAST_HINT}`,
      ),
      reportQuery(
        "report an object that is not a Slonik value",
        "export const find = (event: { type: string }) => sql.unsafe`SELECT id FROM customer WHERE name = ${event}`;",
        dedent`
          The type "{ type: string; }" has no corresponding PostgreSQL type.
          Please add it manually using the "overrides.types" option:
          \`\`\`ts
          {
            "connections": {
              ...,
              "overrides": {
                "types": {
                  "PG TYPE (e.g. 'date')": "{ type: string; }"
                }
              }
            }
          }
          \`\`\`
          Read docs - https://safeql.dev/api/#connections-overrides-types-optional
        `,
      ),
      reportQuery(
        "report a list value of the wrong type",
        "sql.unsafe`SELECT id FROM customer WHERE name IN (${sql.list([1, 2])})`",
        `operator does not exist: text = integer\n${CAST_HINT}`,
      ),
    ],
  });

  ruleTester.run("a value in a fragment", rules["check-sql"], {
    valid: [],
    invalid: [
      { parameter: "string", error: `operator does not exist: uuid = text\n${CAST_HINT}` },
      { parameter: '"a" | "b"', error: `invalid input syntax for type uuid: "a"` },
      {
        parameter: "string | number",
        error: "Union types must result in the same PostgreSQL type (found text, int)",
      },
    ].flatMap(({ parameter, error }) => {
      return [
        { place: "the query", value: "WHERE public_id = ${id}" },
        { place: "a fragment", value: "${sql.fragment`WHERE public_id = ${id}`}" },
      ].map(({ place, value }) => {
        return reportQuery(
          `report a ${parameter} compared with a uuid in ${place}`,
          `export const find = (id: ${parameter}) => sql.unsafe\`SELECT id FROM customer ${value}\`;`,
          error,
        );
      });
    }),
  });
});
