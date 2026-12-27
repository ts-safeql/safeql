import path from "node:path";
import dedent from "dedent";
import { describe } from "vitest";
import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("Slonik queries that choose between fragments", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-slonik", config: {} }],
    schema: `
      CREATE TABLE product (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        price INTEGER NOT NULL,
        store_id INTEGER NOT NULL
      );
      CREATE TABLE store (id INTEGER PRIMARY KEY, city TEXT NOT NULL);
    `,
  });

  const toSource = (code: string) =>
    `import { sql } from "slonik"; import { z } from "zod";\n${code}`;

  const accept = (name: string, code: string) => ({
    name: `should accept ${name}`,
    options: withConnection({ enforceType: "fix" }),
    code: toSource(code),
  });

  const report = (name: string, code: string, error: string, at: string) => {
    const before = toSource(code).slice(0, toSource(code).indexOf(at)).split("\n");
    const position = { line: before.length, column: (before.at(-1) ?? "").length + 1 };

    return {
      ...accept(name, code),
      name: `should report ${name}`,
      errors: [{ messageId: "invalidQuery" as const, data: { error }, ...position }],
    };
  };

  const reportSchema = (name: string, code: string, expected: string) => ({
    ...accept(name, code),
    name: `should report ${name}`,
    output: toSource(code.replace(/(?<=sql\.type\().*(?=\)`)/, expected)),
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
        "a filter or none",
        dedent`
          export const find = (id: number | undefined) =>
            sql.type(z.object({ title: z.string() }))\`
              SELECT title FROM product \${id === undefined ? sql.fragment\`\` : sql.fragment\`WHERE id = \${id}\`}
            \`;
        `,
      ),
      accept(
        "a schema for every version",
        dedent`
          const Product = z.union([z.object({ id: z.number() }), z.object({ id: z.number(), title: z.string() })]);
          export const find = (full: boolean) =>
            sql.type(Product)\`SELECT id \${full ? sql.fragment\`, title\` : sql.fragment\`\`} FROM product\`;
        `,
      ),
      accept(
        "a condition chosen in sql.and",
        dedent`
          export const find = (id: number, title: string, exact: boolean) => sql.type(z.object({ id: z.number() }))\`
            SELECT id FROM product
            WHERE \${sql.and([
              sql.fragment\`id > \${id}\`,
              exact ? sql.fragment\`title = \${title}\` : sql.fragment\`title ILIKE \${title}\`,
            ])}
          \`;
        `,
      ),
      ...[
        {
          form: "a ternary",
          test: "city",
          filter: "city ? sql.fragment`store.city = ${city}` : null",
        },
        {
          form: "&&",
          test: "city !== undefined",
          filter: "city !== undefined && sql.fragment`store.city = ${city}`",
        },
      ].flatMap(({ form, test, filter }) => {
        return ["and", "or"].map((operator) => {
          return accept(
            `a filter on an optional join that is left out with the join, with ${form} in sql.${operator}`,
            dedent`
              export const find = (city?: string) => sql.type(z.object({ id: z.number() }))\`
                SELECT product.id FROM product
                \${${test} ? sql.fragment\`JOIN store ON store.id = product.store_id\` : sql.fragment\`\`}
                WHERE \${sql.${operator}([sql.fragment\`product.id > 0\`, ${filter}])}
              \`;
            `,
          );
        });
      }),
      accept(
        "a filter that is left out with a join that comes after it",
        dedent`
          export const find = (city?: string) => sql.unsafe\`
            SELECT \${sql.and([sql.fragment\`product.id > 0\`, city ? sql.fragment\`store.city = \${city}\` : null])} AS matches
            FROM product \${city ? sql.fragment\`JOIN store ON store.id = product.store_id\` : sql.fragment\`\`}
          \`;
        `,
      ),
      accept(
        "an optional column with an optional field",
        "export const find = (full: boolean) => sql.type(z.object({ id: z.number(), title: z.string().optional() }))`SELECT id ${full ? sql.fragment`, title` : sql.fragment``} FROM product`;",
      ),
      accept(
        "a condition that may be null, built by a helper and used for a join too",
        dedent`
          export const find = (city?: string) => {
            const inCity = city ? sql.and([sql.fragment\`store.city = \${city}\`]) : null;
            return sql.unsafe\`
              SELECT product.id
              FROM product \${inCity ? sql.fragment\`JOIN store ON store.id = product.store_id\` : sql.fragment\`\`}
              WHERE \${inCity ?? sql.fragment\`true\`}
            \`;
          };
        `,
      ),
      accept(
        "a const that may be null, with a fallback",
        dedent`
          export const find = (id?: number) => {
            const where = id ? sql.fragment\`WHERE id = \${id}\` : null;
            return sql.unsafe\`SELECT id FROM product \${where ?? sql.fragment\`\`}\`;
          };
        `,
      ),
    ],
    invalid: [],
  });

  ruleTester.run("mistakes", rules["check-sql"], {
    valid: [],
    invalid: [
      report(
        "an unknown column in one fragment",
        "export const find = (cheap: boolean) => sql.unsafe`SELECT id FROM product ${cheap ? sql.fragment`WHERE cost < 5` : sql.fragment``}`;",
        'column "cost" does not exist (when `cheap`)',
        "cost",
      ),
      report(
        "an unknown column in a fragment used by another fragment",
        "export const find = (cheap: boolean) => sql.unsafe`SELECT id FROM product ${sql.fragment`WHERE ${cheap ? sql.fragment`cost < 5` : sql.fragment`true`}`}`;",
        'column "cost" does not exist (when `cheap`)',
        "cost",
      ),
      report(
        "a value of the wrong type after a choice in the same fragment",
        dedent`
          export const find = (cheap: boolean, id: number) => sql.unsafe\`
            SELECT id FROM product
            \${sql.fragment\`WHERE \${cheap ? sql.fragment\`price < 5\` : sql.fragment\`true\`} AND title = \${id}\`}
          \`;
        `,
        dedent`
          operator does not exist: text = integer
          Hint: No operator matches the given name and argument types. You might need to add explicit type casts.
        `,
        "= ${id}",
      ),
      report(
        "an unknown column in a const that chooses a fragment",
        dedent`
          export const find = (cheap: boolean) => {
            const where = cheap ? sql.fragment\`WHERE cost < 5\` : sql.fragment\`\`;
            return sql.unsafe\`SELECT id FROM product \${where}\`;
          };
        `,
        'column "cost" does not exist (when `cheap`)',
        "${where}",
      ),
      ...[
        { helper: "sql.and", start: "WHERE ${sql.and([", end: "])}" },
        { helper: "sql.or", start: "WHERE ${sql.or([", end: "])}" },
        { helper: "sql.join", start: "WHERE ${sql.join([", end: "], sql.fragment` AND `)}" },
      ].map(({ helper, start, end }) => {
        const choice = "cheap ? sql.fragment`cost < 5` : sql.fragment`price > 5`";

        return report(
          `an unknown column in one version of a condition in ${helper}`,
          `export const find = (cheap: boolean) => sql.unsafe\`SELECT id FROM product ${start}sql.fragment\`id = 1\`, ${choice}${end}\`;`,
          'column "cost" does not exist (when `cheap`)',
          "cost",
        );
      }),
      report(
        "an unknown column in one item of sql.list",
        "export const find = (cheap: boolean) => sql.unsafe`SELECT ${sql.list([sql.fragment`id`, cheap ? sql.fragment`cost` : sql.fragment`price`])} FROM product`;",
        'column "cost" does not exist (when `cheap`)',
        "cost",
      ),
      reportSchema(
        "a schema that misses a version",
        "export const find = (full: boolean) => sql.type(z.object({ id: z.number() }))`SELECT ${full ? sql.fragment`id` : sql.fragment`title`} FROM product`;",
        "z.union([z.object({ title: z.string() }), z.object({ id: z.number() })])",
      ),
    ],
  });
});
