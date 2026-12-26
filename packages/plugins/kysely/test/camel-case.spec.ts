import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

const schema = `
  CREATE TABLE person (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    first_name TEXT NOT NULL,
    address_1 TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE "LOG" ("LOG_TEXT" TEXT NOT NULL);
`;

const missingColumn = {
  messageId: "invalidQuery",
  data: {
    error: dedent`
      column "first_nam" does not exist
      Hint: Perhaps you meant to reference the column "person.first_name".
    `,
  },
} as const;

describe("kysely camelCase option in builder mode", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [toKyselyPlugin({ builder: true, camelCase: true })],
    schema,
  });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "should accept camelCase names however the database reaches the chain",
        options: withConnection(),
        code: toSource(dedent`
          export class People {
            constructor(private readonly db: Kysely<DB>) {}
            shout() {
              return this.db
                .selectFrom("person")
                .select(["firstName", sql<string>\`upper(first_name)\`.as("loudName")])
                .execute();
            }
          }
          export const rename = (id: number, name: string) =>
            db.transaction().execute((trx) =>
              trx
                .updateTable("person")
                .set({ firstName: sql\`trim(\${name})\` })
                .where("id", "=", id)
                .execute(),
            );
          export const add = (trx: Transaction<DB>, name: string) =>
            trx
              .insertInto("person")
              .values({ firstName: sql\`trim(\${name})\` })
              .returning(sql<string>\`\${sql.ref("firstName")}\`.as("firstName"))
              .execute();
        `),
      },
      {
        name: "should accept camelCase keys in a JSON object, as the plugin returns them",
        options: withConnection(),
        code: toSource(dedent`
          db.selectFrom("person")
            .select(sql<{ firstName: string }>\`json_build_object('first_name', first_name)\`.as("asJson"))
            .execute();
        `),
      },
      {
        name: "should name columns with the options given to CamelCasePlugin",
        options: withConnection({
          plugins: [toKyselyPlugin({ builder: true, camelCase: { underscoreBeforeDigits: true } })],
        }),
        code: toSource(dedent`
          db.selectFrom("person").select("address1").where(sql<SqlBool>\`id > 1\`).execute();
        `),
      },
    ],
    invalid: [
      {
        name: "should report a misspelled column beside a fragment",
        options: withConnection(),
        code: toSource(dedent`
          db.selectFrom("person").select("firstNam").where(sql<SqlBool>\`id > 1\`).execute();
        `),
        errors: [missingColumn],
      },
      {
        name: "should report a misspelled column in .where() on a database held in a class field",
        options: withConnection(),
        code: toSource(dedent`
          export class People {
            constructor(private readonly db: Kysely<DB>) {}
            list() {
              return this.db.selectFrom("person").select("firstName").where(sql<SqlBool>\`first_nam <> ''\`).execute();
            }
          }
        `),
        errors: [missingColumn],
      },
      {
        name: "should report a wrong type on a fragment with a camelCase alias",
        options: withConnection(),
        code: toSource(
          'db.selectFrom("person").select(sql<number>`first_name`.as("fullName")).execute();',
        ),
        output: toSource(
          'db.selectFrom("person").select(sql<string>`first_name`.as("fullName")).execute();',
        ),
        errors: [
          {
            messageId: "incorrectTypeAnnotations",
            data: {
              diff: dedent`
                Type annotation doesn't match the query (- annotation, + query):

                - number
                + string
              `,
            },
          },
        ],
      },
    ],
  });
});

describe("kysely camelCase option in default mode", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [toKyselyPlugin({ camelCase: true })],
    schema,
  });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "should accept camelCase names in the row type and in sql.ref()",
        options: withConnection(),
        code: toSource(
          'sql<{ firstName: string }>`select ${sql.ref("firstName")} from person`.execute(db);',
        ),
      },
      {
        name: "should accept snake_case keys in a JSON object with maintainNestedObjectKeys",
        options: withConnection({
          plugins: [toKyselyPlugin({ camelCase: { maintainNestedObjectKeys: true } })],
        }),
        code: toSource(dedent`
          sql<{ asJson: { first_name: string } }>\`
            select json_build_object('first_name', first_name) as as_json from person
          \`.execute(db);
        `),
      },
      {
        name: "should accept camelCase names of upper case columns with upperCase",
        options: withConnection({
          plugins: [toKyselyPlugin({ camelCase: { upperCase: true } })],
        }),
        code: toSource('sql<{ logText: string }>`select "LOG_TEXT" from "LOG"`.execute(db);'),
      },
      {
        name: "should name columns as CamelCasePlugin does when a target has a fieldTransform",
        options: withConnection({
          plugins: [toKyselyPlugin({ camelCase: { upperCase: true } })],
          targets: [{ tag: "sql", fieldTransform: "camel" }],
        }),
        code: toSource('sql<{ logText: string }>`select "LOG_TEXT" from "LOG"`.execute(db);'),
      },
      {
        name: "should accept camelCase names when the connection has a target for another tag",
        options: withConnection({ targets: [{ tag: "gql" }] }),
        code: toSource("sql<{ firstName: string }>`select first_name from person`.execute(db);"),
      },
    ],
    invalid: [
      {
        name: "should fix a column with a digit to the name CamelCasePlugin returns",
        options: withConnection(),
        code: toSource("sql<{ address_1: string }>`select address_1 from person`.execute(db);"),
        output: toSource("sql<{ address1: string }>`select address_1 from person`.execute(db);"),
        errors: [
          {
            messageId: "incorrectTypeAnnotations",
            data: {
              diff: dedent`
                Type annotation doesn't match the query (- annotation, + query):

                  {
                -   address_1: string;
                +   address1: string;
                  }
              `,
            },
          },
        ],
      },
    ],
  });
});

function toKyselyPlugin(config: Record<string, unknown>) {
  return { package: "@ts-safeql/plugin-kysely", config };
}

function toSource(code: string) {
  return dedent`
    import { CamelCasePlugin, type Dialect, Kysely, sql, type SqlBool, type Transaction } from "kysely";
    type DB = { person: { id: number; firstName: string; address1: string } };
    declare const dialect: Dialect;
    const db = new Kysely<DB>({ dialect, plugins: [new CamelCasePlugin()] });
    ${code}
  `;
}
