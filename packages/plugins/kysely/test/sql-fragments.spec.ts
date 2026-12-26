import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

const schema = `
  CREATE TABLE person (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    name TEXT NOT NULL,
    bio TEXT,
    parent_id INTEGER,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  CREATE SCHEMA app;
  CREATE TABLE app.invoice (id INTEGER PRIMARY KEY, total NUMERIC NOT NULL);
`;

const missingColumn = {
  messageId: "invalidQuery",
  data: { error: `column "missing" does not exist` },
} as const;

describe("kysely sql fragments", () => {
  const withConnection = usePluginTestDatabase({ plugins: [toKyselyPlugin({})], schema });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "should not check a value in .values() as a query",
        options: withConnection(),
        code: toSource("db.insertInto('person').values({ name: sql`upper('x')` }).execute();"),
      },
      {
        name: "should not check a condition held in a variable as a query",
        options: withConnection(),
        code: toSource(dedent`
          const hasBio = sql<SqlBool>\`bio is not null\`;
          db.selectFrom("person").selectAll().where(hasBio).execute();
        `),
      },
      {
        name: "should not check a fragment returned from a helper as a query",
        options: withConnection(),
        code: toSource(
          "export const toJson = () => sql<{ id: number }>`json_build_object('id', person.id)`;",
        ),
      },
      {
        name: "should not check a fragment held in a class field as a query",
        options: withConnection(),
        code: toSource(dedent`
          export class People {
            private readonly shout = sql<string>\`upper(person.name)\`;
            list() { return db.selectFrom("person").select(this.shout.as("shout")).execute(); }
          }
        `),
      },
      {
        name: "should skip a query with a condition received as a parameter",
        options: withConnection(),
        code: toSource(dedent`
          export function find(condition: RawBuilder<SqlBool>) {
            return sql<{ id: number }>\`select id from person where \${condition}\`.execute(db);
          }
        `),
      },
      {
        name: "should skip a query with a builder query inside it",
        options: withConnection(),
        code: toSource(dedent`
          const parents = db.selectFrom("person").select("parent_id");
          sql<{ id: number }>\`select id from person where id in (\${parents})\`.execute(db);
        `),
      },
      {
        name: "should skip a query that joins a list received as a parameter",
        options: withConnection(),
        code: toSource(dedent`
          export async function byIds(ids: number[]) {
            return sql<{ id: number }>\`select id from person where id in (\${sql.join(ids)})\`.execute(db);
          }
        `),
      },
      {
        name: "should skip a query with a value that may be a fragment",
        options: withConnection(),
        code: toSource(dedent`
          export function touch(at?: Date, condition?: RawBuilder<SqlBool>) {
            sql\`update person set updated_at = \${at ?? sql\`now()\`}\`.execute(db);
            sql<{ id: number }>\`select id from person where \${condition}\`.execute(db);
          }
        `),
      },
      {
        name: "should skip a query that joins a list filled after it is created",
        options: withConnection(),
        code: toSource(dedent`
          export function find(name?: string) {
            const conditions: Expression<SqlBool>[] = [];
            if (name) conditions.push(sql<SqlBool>\`name = \${name}\`);
            return sql<{ id: number }>\`
              select id from person where \${sql.join(conditions, sql\` and \`)}
            \`.execute(db);
          }
        `),
      },
      {
        name: "should lint a variable declared twice from its own value",
        options: withConnection(),
        code: toSource(dedent`
          var q = sql<{ id: number }>\`select id from person\`;
          var q = q.$castTo<{ id: number }>();
        `),
      },
      {
        name: "should skip a query with a fragment that may be replaced",
        options: withConnection(),
        code: toSource(dedent`
          export function list(withBio: boolean) {
            let columns = sql\`id\`;
            if (withBio) columns = sql\`id, bio\`;
            return sql<{ id: number; bio?: string | null }>\`
              select \${columns} from person
            \`.execute(db);
          }
        `),
      },
    ],
    invalid: [
      {
        name: "should check a query returned from a helper",
        options: withConnection(),
        code: toSource("const build = () => sql`select missing from person`; build().execute(db);"),
        errors: [missingColumn],
      },
      {
        name: "should check a returned query that starts with a comment",
        options: withConnection(),
        code: toSource("export const list = () => sql`/* list */ select missing from person`;"),
        errors: [missingColumn],
      },
      {
        name: "should check a query run in a loop",
        options: withConnection(),
        code: toSource("for (const q of [sql`select missing from person`]) q.execute(db);"),
        errors: [missingColumn],
      },
      {
        name: "should check a query held in a class field",
        options: withConnection(),
        code: toSource(dedent`
          export class People {
            private readonly all = sql\`select missing from person\`;
            list() { return this.all.execute(db); }
          }
        `),
        errors: [missingColumn],
      },
      {
        name: "should check a query held on an object",
        options: withConnection(),
        code: toSource("const Q = { all: sql`select missing from person` }; Q.all.execute(db);"),
        errors: [missingColumn],
      },
      {
        name: "should check a query run inside another call",
        options: withConnection(),
        code: toSource("db.executeQuery(sql`select missing from person`.compile(db));"),
        errors: [missingColumn],
      },
      {
        name: "should check a query run through a variable whatever it starts with",
        options: withConnection(),
        code: toSource("const q = sql`(select missing from person)`; q.execute(db);"),
        errors: [missingColumn],
      },
      {
        name: "should check an exported query run in the same file whatever it starts with",
        options: withConnection(),
        code: toSource("export const q = sql`(select missing from person)`; q.execute(db);"),
        errors: [missingColumn],
      },
      {
        name: "should check a query kept in a variable when the query around it is skipped",
        options: withConnection(),
        code: toSource(dedent`
          export function list(sort: string) {
            const people = sql\`select missing from person\`;
            return sql<{ id: number }>\`\${people} order by \${sql.ref(sort)}\`.execute(db);
          }
        `),
        errors: [missingColumn],
      },
      {
        name: "should check either query of a conditional that is run",
        options: withConnection(),
        code: toSource(dedent`
          const everyone = 1 > 2;
          const ids = everyone ? sql\`(select missing from person)\` : sql<{ id: number }>\`select 1 as id\`;
          ids.execute(db);
        `),
        errors: [missingColumn],
      },
      {
        name: "should check an exported query that is not run in its file",
        options: withConnection(),
        code: toSource("export const q = sql`select missing from person`;"),
        errors: [missingColumn],
      },
    ],
  });
});

describe("kysely sql fragments in builder mode", () => {
  const withConnection = usePluginTestDatabase({
    plugins: [toKyselyPlugin({ builder: true })],
    schema,
  });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "should accept fragments beside runtime values in .set()",
        options: withConnection(),
        code: toSource(dedent`
          export function rename(id: number, name: string, bio?: string) {
            return db
              .updateTable("person")
              .set({ name: sql\`trim(\${name})\`, bio, updated_at: sql\`now()\` })
              .where("id", "=", id)
              .execute();
          }
        `),
      },
      {
        name: "should skip a chain with a column that may be a value or a fragment",
        options: withConnection(),
        code: toSource(dedent`
          export function touch(at?: Date) {
            return db
              .updateTable("person")
              .set({ name: sql\`trim(name)\`, updated_at: at ?? sql\`now()\` })
              .execute();
          }
        `),
      },
      {
        name: "should skip a chain with an expression received as a parameter",
        options: withConnection(),
        code: toSource(dedent`
          export function shout(name: Expression<string>) {
            return db.selectFrom("person").select(sql<string>\`\${name}\`.as("shout")).execute();
          }
        `),
      },
      {
        name: "should use the schema of a database held in a variable",
        options: withConnection(),
        code: toSource(dedent`
          const appDb = db.withSchema("app");
          appDb.selectFrom("invoice").select(sql<string>\`total\`.as("total")).execute();
        `),
      },
      {
        name: "should not use the schema of a database variable that may be replaced",
        options: withConnection(),
        code: toSource(dedent`
          let scoped = db.withSchema("app");
          scoped = db;
          scoped.selectFrom("person").select(sql<string>\`name\`.as("name")).execute();
        `),
      },
      {
        name: "should skip a chain on a database with a schema held in a let",
        options: withConnection(),
        code: toSource(dedent`
          let scoped = db.withSchema("app");
          scoped.selectFrom("invoice").select(sql<string>\`total\`.as("total")).execute();
        `),
      },
      {
        name: "should skip chains in a project that imports CamelCasePlugin",
        options: withConnection(),
        code: toSource(dedent`
          import { CamelCasePlugin } from "kysely";
          const camelDb = db.withPlugin(new CamelCasePlugin());
          camelDb.selectFrom("person").select("parentId").where(sql<SqlBool>\`id > 1\`).execute();
        `),
      },
    ],
    invalid: [
      {
        name: "should check a fragment in .set() inside a transaction",
        options: withConnection(),
        code: toSource(dedent`
          db.transaction().execute((trx) =>
            trx.updateTable("person").set({ bio: sql\`upper(missing)\` }).execute(),
          );
        `),
        errors: [missingColumn],
      },
      {
        name: "should check a fragment in .values()",
        options: withConnection(),
        code: toSource(dedent`
          export const add = (name: string) =>
            db.insertInto("person").values([{ name, bio: sql\`upper(\${name}) || missing\` }]).execute();
        `),
        errors: [missingColumn],
      },
      {
        name: "should check a fragment compared with a column in .where()",
        options: withConnection(),
        code: toSource(dedent`
          db.selectFrom("person").selectAll().where("name", "=", sql<string>\`upper(missing)\`).execute();
        `),
        errors: [missingColumn],
      },
      {
        name: "should check a chain with a condition held in a variable",
        options: withConnection(),
        code: toSource(dedent`
          const isBlank = sql<SqlBool>\`missing is null\`;
          db.updateTable("person").set({ bio: sql\`upper(name)\` }).where(isBlank).execute();
        `),
        errors: [missingColumn],
      },
      {
        name: "should check a chain on a new database with a schema",
        options: withConnection(),
        code: toSource(dedent`
          declare const dialect: Dialect;
          export const appDb = new Kysely<any>({ dialect }).withSchema("app");
          appDb.selectFrom("invoice").select(sql<string>\`missing\`.as("total")).execute();
        `),
        errors: [missingColumn],
      },
    ],
  });
});

function toKyselyPlugin(config: { builder?: boolean }) {
  return { package: "@ts-safeql/plugin-kysely", config };
}

function toSource(code: string) {
  return dedent`
    import { type Dialect, type Expression, Kysely, type RawBuilder, sql, type SqlBool } from "kysely";
    declare const db: Kysely<any>;
    ${code}
  `;
}
