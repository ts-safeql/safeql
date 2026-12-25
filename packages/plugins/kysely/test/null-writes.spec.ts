import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("kysely sql helpers that write a value that can be null", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [{ package: "@ts-safeql/plugin-kysely", config: {} }],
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
    code: toSource(code),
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
        "sql.val with a value that cannot be null, or that TypeScript does not know",
        dedent`
          export const add = (name: string) =>
            sql\`INSERT INTO member (name) VALUES (\${sql.val(name)})\`.execute(db);
          export const addAny = (name: any) =>
            sql\`INSERT INTO member (name) VALUES (\${sql.val(name)})\`.execute(db);
        `,
      ),
      accept(
        "sql.val with a value that can be undefined",
        dedent`
          export const add = (input: { name?: string }) =>
            sql\`INSERT INTO member (name) VALUES (\${sql.val(input.name)})\`.execute(db);
        `,
      ),
      accept(
        "sql.val with a value that can be null in a column that accepts NULL",
        dedent`
          export const update = (bio: string | null) =>
            sql\`UPDATE member SET bio = \${sql.val(bio)}\`.execute(db);
        `,
      ),
      accept(
        "a constant checked before it is used in a fragment",
        dedent`
          declare function findName(): Promise<string | null>;
          export async function rename() {
            const name = await findName();
            if (!name) throw new Error("missing");
            await sql\`UPDATE member SET \${sql\`name = \${name}\`}\`.execute(db);
          }
        `,
      ),
      accept(
        "a fragment or sql.val in a variable whose value is checked before the write",
        dedent`
          export function rename(name: string | null) {
            const assignment = sql\`name = \${name}\`;
            if (!name) return;
            return sql\`UPDATE member SET \${assignment}\`.execute(db);
          }
          export function add(name: string | null) {
            const value = sql.val(name);
            if (!name) return;
            return sql\`INSERT INTO member (name) VALUES (\${value})\`.execute(db);
          }
        `,
      ),
      accept(
        "a value asserted not to be null in a fragment",
        dedent`
          export const rename = (name: string | null) =>
            sql\`UPDATE member SET \${sql\`name = \${name!}\`}\`.execute(db);
        `,
      ),
      accept(
        "an UPDATE whose WHERE tests a constant written in a fragment",
        dedent`
          declare function findName(): Promise<string | null>;
          export async function rename() {
            const name = await findName();
            await sql\`UPDATE member SET \${sql\`name = \${name}\`} WHERE \${name}::text IS NOT NULL\`.execute(db);
          }
        `,
      ),
      accept(
        "an UPDATE whose WHERE matches no row when the value is null",
        dedent`
          export const rename = (name: string | null) =>
            sql\`UPDATE member SET name = \${sql.val(name)} WHERE \${name}::text IS NOT NULL\`.execute(db);
        `,
      ),
      accept(
        "a result that a fragment given to sql.val can make null",
        dedent`
          export const list = () =>
            sql<{ bio: string | null }>\`SELECT \${sql.val(sql\`NULL::text\`)} AS bio\`.execute(db);
        `,
      ),
    ],
    invalid: [
      report(
        "a constant that can be null in a fragment",
        dedent`
          declare function findName(): Promise<string | null>;
          export async function rename() {
            const name = await findName();
            await sql\`UPDATE member SET \${sql\`name = \${name}\`}\`.execute(db);
          }
        `,
      ),
      report(
        "sql.val",
        dedent`
          export const add = (name: string | null) =>
            sql\`INSERT INTO member (name) VALUES (\${sql.val(name)})\`.execute(db);
        `,
      ),
      report(
        "a plain value in a fragment",
        dedent`
          export const update = (bio: string, name: string | null) =>
            sql\`UPDATE member SET \${sql\`bio = \${bio}, name = \${name}\`}\`.execute(db);
        `,
      ),
      report(
        "a value in sql.join after a value written in the list",
        dedent`
          export const add = (name: string | null) =>
            sql\`INSERT INTO member (bio, name) VALUES (\${sql.join(["new", sql.val(name)])})\`.execute(db);
        `,
      ),
    ],
  });
});

function toSource(code: string) {
  return dedent`
    import { Kysely, sql } from "kysely";
    declare const db: Kysely<any>;
    ${code}
  `;
}
