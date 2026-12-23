import path from "node:path";
import dedent from "dedent";
import { describe } from "vitest";
import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

const CAST_HINT =
  "Hint: No operator matches the given name and argument types. You might need to add explicit type casts.";

describe("Slonik helpers that hold other SQL", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-slonik", config: {} }],
    schema: `
      CREATE TABLE customer (
        id INTEGER PRIMARY KEY,
        public_id UUID NOT NULL,
        name TEXT NOT NULL,
        email TEXT,
        avatar BYTEA
      );
    `,
  });

  const toSource = (code: string) =>
    `import { sql, type BinarySqlToken, type BooleanExpressionSqlToken, type FragmentSqlToken, type ValueExpression } from "slonik"; import { z } from "zod";\n${code}`;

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
        "skip a query whose SQL comes from elsewhere",
        dedent`
          type Filter = BooleanExpressionSqlToken | FragmentSqlToken;

          export function search(filter: Filter, value: ValueExpression, extra: BooleanExpressionSqlToken | undefined, ids: number[], byName: boolean) {
            const where = sql.fragment\`WHERE \${filter} AND name = \${value}\`;
            sql.unsafe\`SELECT missing FROM customer WHERE \${filter}\`;
            sql.unsafe\`SELECT missing FROM customer WHERE name = \${value}\`;
            sql.unsafe\`SELECT missing FROM customer \${where}\`;
            sql.unsafe\`SELECT missing FROM customer WHERE \${sql.and([extra])}\`;
            sql.unsafe\`SELECT missing FROM customer WHERE id IN (\${sql.join(ids, sql.fragment\`, \`)})\`;
            sql.unsafe\`SELECT missing FROM customer WHERE \${sql.or([byName ? sql.fragment\`name = 'a'\` : sql.fragment\`id = 1\`])}\`;
          }
        `,
      ),
      accept(
        "skip a query whose list gets more members later",
        dedent`
          const columns = [sql.fragment\`id\`];
          columns.push(sql.fragment\`name\`);
          sql.type(z.object({ id: z.number(), name: z.string() }))\`SELECT \${sql.list(columns)} FROM customer\`;
        `,
      ),
    ],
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
      reportSchema(
        "report a wrong schema for columns listed with sql.join",
        dedent`
          const columns = [sql.identifier(["id"]), sql.identifier(["name"])];
          sql.type(z.object({ id: z.number() }))\`SELECT \${sql.join(columns, sql.fragment\`, \`)} FROM customer\`;
        `,
        "z.object({ id: z.number(), name: z.string() })",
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
